import { expect, type Page, test } from "@playwright/test";
import type { ItemDetail } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotStatus, person } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";
import { watchedSessions } from "./fixtures/task-links.ts";

const secondaryBot = { ...bot, id: "scope-helper", handle: "scope-helper", displayName: "项目助手", isDefault: false };
const secondary = {
	...conversation,
	id: "scope-helper-chat",
	isPrimary: false,
	members: conversation.members.map((member) =>
		member.memberId === bot.id
			? { ...member, memberId: secondaryBot.id, handle: secondaryBot.handle, displayName: secondaryBot.displayName }
			: member,
	),
};
const task: ItemDetail = {
	id: "scope-task",
	source: "conversation",
	title: "验收桌面任务页",
	state: "completed",
	botMemberId: bot.id,
	conversationId: "scope-task",
	startedAt: "2026-11-24T00:00:00Z",
	endedAt: "2026-11-24T00:01:00Z",
	failureReason: null,
	result: null,
	instruction: null,
	steps: [],
	cancellable: false,
	pausable: false,
};
const taskSnapshots = (taskId?: string) =>
	`yonder.detail-tabs.v1.${person.id}.${JSON.stringify(taskId ? ["tasks", taskId] : ["tasks"])}`;

async function setup(page: Page) {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
		let callback = 0;
		Object.assign(window, {
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => ++callback,
				unregisterCallback() {},
				invoke: async (command: string) => (command === "get_desktop_refresh_token" ? "scope-fixture" : null),
			},
		});
	});
	const api = await isolateChat(page);
	await watchedSessions(page, task);
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [secondaryBot] } }));
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, secondary] } }));
	await page.route(`**/v1/conversations/${secondary.id}/messages**`, (route) =>
		route.fulfill({
			json: {
				items: [
					{ ...message("scope-01", "帮我看看桌面任务的验收进度。", true), conversationId: secondary.id },
					{
						...message("scope-02", "我已经整理好了，接下来可以打开任务页看详情。"),
						conversationId: secondary.id,
						senderId: secondaryBot.id,
					},
				],
				hasMore: false,
				nextCursor: null,
			},
		}),
	);
	await page.route(
		(url) => url.pathname === "/v1/items",
		(route) => route.fulfill({ json: { items: [task], nextCursor: null } }),
	);
	await page.route(`**/v1/items/${task.id}`, (route) => route.fulfill({ json: task }));
	await page.route(`**/v1/items/${task.id}/session`, (route) =>
		route.fulfill({ json: { conversation: { ...conversation, id: task.id, isPrimary: false, title: task.title } } }),
	);
	await page.route(`**/v1/conversations/${task.id}/messages**`, (route) =>
		route.fulfill({
			json: {
				items: [{ ...message("scope-03", "任务详情中的独立会话。"), conversationId: task.id }],
				hasMore: false,
				nextCursor: null,
			},
		}),
	);
	return api;
}

test.use({ viewport: { width: 1384, height: 900 }, reducedMotion: "reduce" });

test("Mac task list and detail never inherit a Bot status, while returning restores the source chat", async ({
	page,
}) => {
	await setup(page);
	await page.goto(`/ai/${secondary.id}`);
	const rail = page.locator("nav").filter({ has: page.locator("header[data-tauri-drag-region]") });
	const sidebar = page.locator("[data-detail-pane]");
	const dock = page.locator("[data-detail-dock]");
	await openBotStatus(page);
	await expect(page.getByRole("dialog", { name: "Bot 状态", exact: true })).toBeVisible();
	await page.getByRole("radio", { name: "设定" }).click();
	await page.getByRole("button", { name: "基本资料", exact: true }).click();
	await expect(sidebar.getByRole("region", { name: "基本资料", exact: true })).toBeVisible();

	await rail.getByRole("button", { name: "持续关注", exact: true }).click();
	await expect(page).toHaveURL(/\/tasks$/);
	await expect(page.getByRole("heading", { name: "自动整理" })).toBeVisible();
	await expect(sidebar.getByRole("region", { name: "Bot 状态", exact: true })).toHaveCount(0);
	await expect(dock).toHaveCSS("width", "0px");
	expect(await page.evaluate((key) => localStorage.getItem(key), taskSnapshots())).toBeNull();

	await page.getByRole("button", { name: new RegExp(task.title) }).click();
	await expect(page.getByRole("heading", { name: task.title })).toBeVisible();
	await expect(page.getByText("任务详情中的独立会话。")).toBeVisible();
	await expect(sidebar.getByRole("region", { name: "Bot 状态", exact: true })).toHaveCount(0);
	await expect(dock).toHaveCSS("width", "0px");

	await page.goBack();
	await expect(page).toHaveURL(/\/tasks$/);
	await page.goBack();
	await expect(page).toHaveURL(new RegExp(`/ai/${secondary.id}$`));
	await expect(sidebar.getByRole("region", { name: "基本资料", exact: true })).toBeVisible();
});

test("previously saved chat panels are ignored on task routes even after reload", async ({ page }) => {
	await setup(page);
	await page.addInitScript(
		({ keys, botId, conversationId }) => {
			for (const key of keys) {
				localStorage.setItem(
					key,
					JSON.stringify({
						tabs: [
							{
								settings: false,
								entries: [
									{ kind: "bot-status", id: botId, conversationId },
									{ kind: "bot", id: botId, conversationId },
								],
							},
						],
						active: `bot-status:${botId}`,
						expanded: true,
					}),
				);
			}
		},
		{ keys: [taskSnapshots(), taskSnapshots(task.id)], botId: bot.id, conversationId: conversation.id },
	);
	await page.goto("/tasks");
	await expect(page.getByRole("heading", { name: "自动整理" })).toBeVisible();
	await expect(page.getByRole("region", { name: "Bot 状态", exact: true })).toHaveCount(0);
	await expect(page.locator("[data-detail-dock]")).toHaveCSS("width", "0px");
	await page.getByRole("button", { name: new RegExp(task.title) }).click();
	await expect(page.getByRole("heading", { name: task.title })).toBeVisible();
	await page.reload();
	await expect(page.getByRole("heading", { name: task.title })).toBeVisible();
	await expect(page.getByRole("region", { name: "Bot 状态", exact: true })).toHaveCount(0);
	await expect(page.locator("[data-detail-dock]")).toHaveCSS("width", "0px");
});

test("a watched session is marked read only when opened and leaves the source list clear of chat badges", async ({
	page,
}) => {
	const api = await setup(page);
	let reads = 0;
	await page.route(`**/v1/conversations/${task.id}/read`, (route) => {
		reads += 1;
		return route.fulfill({ json: { ok: true } });
	});
	await page.goto("/ai");
	await skipDeviceWelcome(page);
	await expect.poll(api.connected).toBe(true);
	const tab = page.locator("nav").getByRole("button", { name: "持续关注", exact: true });
	await expect(tab).not.toHaveAttribute("aria-describedby");
	api.reloadConversation();
	await tab.click();
	const row = page.getByRole("button", { name: new RegExp(task.title) }).and(page.locator("[data-list-row]"));
	await expect(row).toContainText("没有新变化");
	await expect(row.getByRole("img", { name: /未读/ })).toHaveCount(0);
	expect(reads).toBe(0);
	await row.click();
	await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
	await expect(row).toContainText("没有新变化");
	await expect(tab).not.toHaveAttribute("aria-describedby");
	await expect(page.getByText("任务详情中的独立会话。")).toBeVisible();
	await expect.poll(() => reads).toBe(1);
	await page.goBack();
	await expect(page).toHaveURL(/\/tasks$/);
	await expect(row).toBeVisible();
	expect(reads).toBe(1);
});
