import { devices, expect, type Page, test } from "@playwright/test";
import type { ItemDetail } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotStatus } from "./chat-fixture.ts";
import { linkedReply } from "./fixtures/task-links.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
const id = "cnv-activity-task";
const oldTitle = "整理周报";
const title = "汇总本周进展";
const sessionText = "本周已收齐三份记录。";
const second = {
	...bot,
	id: "research-bot",
	isDefault: false,
	handle: "research",
	displayName: "小北",
	botRoleLabel: "调研",
};

async function openChat(page: Page, { denied = false, path = "/ai", assistant = bot } = {}) {
	const question = message("question-01", "进展怎么样了？", true);
	const api = await isolateChat(page, {
		items: [question, linkedReply(question, { kind: "item", id, title: oldTitle })],
	});
	const members = conversation.members.map((member) =>
		member.kind === "bot"
			? { ...member, memberId: assistant.id, handle: assistant.handle, displayName: assistant.displayName }
			: member,
	);
	if (assistant !== bot) {
		const chat = { ...conversation, id: "second-chat", isPrimary: false, members };
		await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [bot, assistant] } }));
		await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, chat] } }));
	}
	const task: ItemDetail = {
		id,
		title,
		source: "conversation",
		state: "failed",
		botMemberId: assistant.id,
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
		route.fulfill(
			denied ? forbidden : { json: { conversation: { ...conversation, id, title, members, isPrimary: false } } },
		),
	);
	const sent: string[] = [];
	await page.route(`**/v1/conversations/${id}/messages**`, (route) => {
		if (route.request().method() === "POST") {
			const { body, clientNonce } = route.request().postDataJSON();
			sent.push(body);
			const saved = { ...message("session-04", body, true), conversationId: id, clientNonce };
			return route.fulfill({ json: { message: saved, clientNonce } });
		}
		return route.fulfill({
			json: {
				items: [{ ...message("session-03", sessionText), conversationId: id, senderId: assistant.id }],
				hasMore: false,
				nextCursor: null,
			},
		});
	});
	await page.goto(path);
	return { sent, otherChats: api.sent };
}

async function openActivityTask(page: Page) {
	await openBotStatus(page);
	const status = page.getByRole("dialog", { name: "助理状态", exact: true });
	await status.getByRole("button", { name: new RegExp(`^${title}`) }).click();
	await expect(page).toHaveURL(new RegExp(`/tasks/${id}$`));
}

async function expectFullTask(page: Page) {
	await expect(page.getByRole("log").getByText(sessionText, { exact: true })).toBeInViewport();
	const header = page.locator("[data-task-chat]");
	await expect(header.getByRole("heading", { name: title, exact: true })).toBeVisible();
	await expect(header).toContainText("失败");
	await expect(header.locator("time")).toBeVisible();
	await expect(page.locator("[data-task-pane-reader]")).toHaveCount(0);
	await expect(page.getByRole("dialog", { name: "助理状态", exact: true })).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/tasks/${id}$`));
}

async function closeRestoredActivity(page: Page) {
	const activity = page.getByRole("dialog", { name: "助理状态", exact: true });
	await expect(activity.getByRole("button", { name: new RegExp(`^${title}`) })).toBeVisible();
	await page.keyboard.press("Escape");
}

async function backToChat(page: Page, viaActivity = false) {
	await page.goBack();
	if (viaActivity) await closeRestoredActivity(page);
	await expect(page).toHaveURL(/\/ai$/);
	await expect(page.getByRole("button", { name: "助理状态", exact: true })).toBeVisible();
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
		test("Bot activity opens task chat directly and Back restores the activity", async ({ page }) => {
			await openChat(page);
			await openActivityTask(page);
			await expectFullTask(page);
			await backToChat(page, true);
		});
		test("a secondary assistant's task keeps its own identity and only receives replies in its task chat", async ({
			page,
		}) => {
			const { sent, otherChats } = await openChat(page, { assistant: second });
			await openActivityTask(page);
			await expectFullTask(page);
			const identity = page.locator("[data-frame-header] [data-chat-agent-title]");
			await expect(identity.locator("[data-bot-display-name]")).toHaveText(second.displayName);
			await expect(identity.locator("[data-bot-duty]")).toHaveText(second.botRoleLabel);
			const input = page.getByRole("textbox", { name: new RegExp(second.displayName) });
			const followUp = "请补上这周的日期。";
			await input.fill(followUp);
			await input.press("Enter");
			await expect.poll(() => sent).toEqual([followUp]);
			expect(otherChats).toEqual([]);
			await backToChat(page, true);
			await expect(page.getByText(followUp, { exact: true })).toHaveCount(0);
		});
	});
}

test("a task with the right session ID but a different assistant stays read-only", async ({ page }) => {
	const { sent, otherChats } = await openChat(page, { assistant: second });
	await page.route(`**/v1/items/${id}/session`, (route) =>
		route.fulfill({ json: { conversation: { ...conversation, id, title, isPrimary: false } } }),
	);
	await openActivityTask(page);
	await expect(page.getByText("原助理暂不可用，你仍可查看已有记录。")).toBeVisible();
	await expect(page.getByRole("textbox")).toHaveCount(0);
	await expect(page.getByText(sessionText)).toHaveCount(0);
	expect([...sent, ...otherChats]).toEqual([]);
	await backToChat(page, true);
});

test.describe("phone navigation", () => {
	test.use({ ...phone, deviceScaleFactor: 1 });
	test("header back returns to the originating Bot chat", async ({ page }, info) => {
		const path = `/ai/${conversation.id}`;
		await openChat(page, { path });
		await openActivityTask(page);
		await expectFullTask(page);
		await page.getByRole("button", { name: "返回", exact: true }).click();
		await expect(page).toHaveURL(path);
		const activity = page.getByRole("dialog", { name: "助理状态", exact: true });
		await expect(activity.getByRole("button", { name: new RegExp(`^${title}`) })).toBeVisible();
		await expect(activity).toBeInViewport({ ratio: 0.99 });
		await page.screenshot({ path: info.outputPath("back-to-activity.png"), animations: "disabled" });
		await activity.getByRole("button", { name: "关闭", exact: true }).click();
		await expect(page.getByText("可以打开详情查看。")).toBeVisible();
		await expect(page.getByText(oldTitle)).toHaveCount(0);
		await expect(page.getByRole("dialog")).toHaveCount(0);
	});

	test("a reply menu opens the current task without exposing a stale title", async ({ page }) => {
		await openChat(page);
		await openLinkedTask(page);
		await expectFullTask(page);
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
