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
	await status.getByRole("button", { name: new RegExp(title) }).click();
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
	await expect(activity.getByRole("button", { name: new RegExp(title) })).toBeVisible();
	await activity.getByRole("button", { name: "关闭", exact: true }).click();
}

async function backToChat(page: Page, viaActivity = false) {
	await page.goBack();
	if (viaActivity) await closeRestoredActivity(page);
	await expect(page).toHaveURL(/\/ai$/);
	await expect(page.getByRole("button", { name: "Bot 状态", exact: true })).toBeVisible();
	await expect(page.locator("[data-message-reference]")).toContainText(oldTitle);
	await expect(page.getByRole("dialog")).toHaveCount(0);
}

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
		await expect(page.locator("[data-message-reference]")).toContainText(oldTitle);
		await expect(page.getByRole("dialog")).toHaveCount(0);
	});

	test("an old reference opens the current task and preserves its original wording", async ({ page }) => {
		await openChat(page);
		await page.locator("[data-message-reference]").click();
		await expectFullTask(page, "phone");
		await backToChat(page);
	});

	test("a denied reference can return to chat without exposing task content", async ({ page }) => {
		await openChat(page, { denied: true });
		await page.locator("[data-message-reference]").click();
		await expect(page.getByRole("button", { name: "重试", exact: true })).toBeVisible();
		await expect(page.getByText(sessionText)).toHaveCount(0);
		await expect(page.getByText(title, { exact: true })).toHaveCount(0);
		await backToChat(page);
	});
});
