import { devices, expect, type Page, test } from "@playwright/test";
import type { ItemDetail } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotStatus } from "./chat-fixture.ts";
import { linkedReply } from "./fixtures/task-links.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
const id = "cnv-activity-task";
const oldTitle = "整理周报";
const title = "汇总本周进展";
const sessionText = "本周已收齐三份记录。";

async function openChat(page: Page, { denied = false, path = "/ai" } = {}) {
	const question = message("question-01", "进展怎么样了？", true);
	await isolateChat(page, { items: [question, linkedReply(question, { kind: "item", id, title: oldTitle })] });
	const task: ItemDetail = {
		id,
		title,
		source: "conversation",
		state: "failed",
		botMemberId: bot.id,
		conversationId: id,
		startedAt: new Date(Date.now() - 60_000).toISOString(),
		endedAt: new Date().toISOString(),
		failureReason: "整理超时",
		result: null,
		instruction: null,
		steps: [],
		cancellable: false,
		pausable: false,
	};
	await page.route(`**/v1/bots/${bot.id}/status?**`, (route) =>
		route.fulfill({ json: { items: [task], activity: [], pending: [] } }),
	);
	const forbidden = { status: 403, json: { code: "forbidden" } };
	await page.route(`**/v1/items/${id}`, (route) => route.fulfill(denied ? forbidden : { json: task }));
	await page.route(`**/v1/items/${id}/session`, (route) =>
		route.fulfill(denied ? forbidden : { json: { conversation: { ...conversation, id, title, isPrimary: false } } }),
	);
	await page.route(`**/v1/conversations/${id}/messages**`, (route) =>
		route.fulfill({
			json: {
				items: [{ ...message("session-03", sessionText), conversationId: id }],
				hasMore: false,
				nextCursor: null,
			},
		}),
	);
	await page.goto(path);
}

async function openActivityTask(page: Page, layout: "desktop" | "phone") {
	await openBotStatus(page);
	const status = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await status.getByRole("button", { name: new RegExp(`^${title}`) }).click();
	const original = page.locator("[data-task-pane-reader]").getByRole("link", { name: "查看原文", exact: true });
	await expect(original).toHaveAttribute("href", `/tasks/${id}`);
	await original.click();
	await expectFullTask(page, layout);
}

async function expectFullTask(page: Page, layout: "desktop" | "phone") {
	await expect(page.getByText(sessionText, { exact: true })).toBeInViewport();
	const details = page.locator("[data-task-pane-reader]");
	if (layout === "desktop") await expect(details).toContainText("失败");
	else await expect(details).toHaveCount(0);
	await expect(page.getByRole("dialog", { name: "Bot 状态", exact: true })).toHaveCount(0);
	await expect(page.locator("[data-frame-header]").getByText(title, { exact: true })).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`/tasks/${id}$`));
}

async function closeRestoredActivity(page: Page) {
	const activity = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await expect(activity.getByRole("button", { name: new RegExp(`^${title}`) })).toBeVisible();
	await activity.getByRole("button", { name: "关闭", exact: true }).click();
}

async function backToChat(page: Page, viaActivity = false) {
	await page.goBack();
	if (viaActivity) await closeRestoredActivity(page);
	await expect(page).toHaveURL(/\/ai$/);
	await expect(page.getByRole("button", { name: "Bot 状态", exact: true })).toBeVisible();
	await expect(page.getByText("可以打开详情查看。")).toBeVisible();
	await expect(page.getByText(oldTitle)).toHaveCount(0);
	await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function openLinkedTask(page: Page) {
	await expect(page.locator("[data-message-reference]")).toHaveCount(0);
	await page.getByText("可以打开详情查看。").click({ button: "right" });
	await page.getByRole("menuitem", { name: "查看事项", exact: true }).click();
}

test("a silent linked reply keeps both tasks on the original prompt without a blank row", async ({ page }) => {
	const question = message("prompt-01", "分别核对这两份材料", true);
	const first = { kind: "item", id: "task-a", title: "核对报价" } as const;
	const second = { kind: "item", id: "task-b", title: "核对合同" } as const;
	const reply = { ...linkedReply(question, first, second, first), body: null };
	await isolateChat(page, { items: [question, reply] });
	await page.goto("/ai");
	const prompt = page.getByText("分别核对这两份材料");
	await expect(prompt).toBeVisible();
	await expect(page.locator("[data-message-reference], [data-message-id=linked-02]")).toHaveCount(0);
	await prompt.click({ button: "right" });
	await expect(page.getByRole("menuitem", { name: first.title })).toHaveCount(1);
	await page.getByRole("menuitem", { name: second.title }).click();
	await expect(page).toHaveURL(/\/tasks\/task-b$/);
});

for (const layout of ["desktop", "phone"] as const) {
	test.describe(layout, () => {
		if (layout === "phone") test.use({ ...phone, reducedMotion: "no-preference", deviceScaleFactor: 1 });
		test("Bot activity opens the full task through its detail", async ({ page }) => {
			await openChat(page);
			await openActivityTask(page, layout);
			if (layout === "phone") {
				await page.goBack();
				await expect(page).toHaveURL(`/ai?activity=items&focus=${id}`);
				await expect(page.locator("[data-task-pane-reader]")).toContainText(title);
				await backToChat(page, true);
			}
		});
	});
}

test.describe("phone navigation", () => {
	test.use({ ...phone, deviceScaleFactor: 1 });
	test("header back returns to the originating Bot chat", async ({ page }, info) => {
		const path = `/ai/${conversation.id}`;
		await openChat(page, { path });
		await openActivityTask(page, "phone");
		await page.getByRole("button", { name: "返回", exact: true }).click();
		await expect(page).toHaveURL(`${path}?activity=items&focus=${id}`);
		const detail = page.getByRole("dialog", { name: "事项", exact: true });
		await expect(detail.getByRole("heading", { name: title })).toBeVisible();
		await expect(detail).toBeInViewport({ ratio: 0.99 });
		await page.screenshot({ path: info.outputPath("back-to-item.png"), animations: "disabled" });
		await detail.getByRole("button", { name: "返回", exact: true }).click();
		await expect(page).toHaveURL(path);
		await closeRestoredActivity(page);
		await expect(page.getByText("可以打开详情查看。")).toBeVisible();
		await expect(page.getByText(oldTitle)).toHaveCount(0);
		await expect(page.getByRole("dialog")).toHaveCount(0);
	});

	test("a reply menu opens the current task without exposing a stale title", async ({ page }) => {
		await openChat(page);
		await openLinkedTask(page);
		await expectFullTask(page, "phone");
		await backToChat(page);
	});

	test("a denied reference can return to chat without exposing task content", async ({ page }) => {
		await openChat(page, { denied: true });
		await openLinkedTask(page);
		await expect(page.getByRole("button", { name: "重试", exact: true })).toBeVisible();
		await expect(page.getByText(sessionText)).toHaveCount(0);
		await expect(page.getByText(title, { exact: true })).toHaveCount(0);
		await backToChat(page);
	});
});
