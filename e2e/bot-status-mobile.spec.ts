import { devices, expect, test } from "@playwright/test";
import { bot, conversation, isolateChat, message, openBotStatus } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.use({ ...phone, reducedMotion: "no-preference", deviceScaleFactor: 1 });

test("phone Bot status follows the avatar, cancels an interrupted swipe, and survives rotation", async ({
	page,
}, info) => {
	await isolateChat(page);
	const now = Date.now();
	const activity = Array.from({ length: 18 }, (_, index) => ({
		id: String(index),
		kind: "question",
		title: `会议纪要 ${index + 1}`,
		at: new Date(now - index * 60_000).toISOString(),
		conversationId: conversation.id,
		botId: bot.id,
	}));
	await page.route(`**/v1/bots/${bot.id}/status?**`, (route) =>
		route.fulfill({ json: { items: [], activity, pending: [] } }),
	);
	await page.goto("/ai");
	const trigger = page.getByRole("button", { name: "Bot 状态", exact: true });
	const dialog = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	const pencil = dialog.locator("[data-reveal-target] .glass-control");
	const frame = dialog.locator("..");
	const scroll = dialog.locator("[data-bot-status-scroll]");
	await openBotStatus(page);
	await expect(dialog).toHaveCSS("clip-path", "none");
	await expect(dialog.getByText("会议纪要 1", { exact: true })).toBeVisible();
	await page.screenshot({ path: info.outputPath("status.png") });
	const session = await page.context().newCDPSession(page);
	const drag = async (end: "touchCancel" | "touchEnd") => {
		for (const x of [6, 28, 113, 236])
			await session.send("Input.dispatchTouchEvent", {
				type: x === 6 ? "touchStart" : "touchMove",
				touchPoints: [{ x, y: 310 }],
			});
		await expect(dialog).toHaveCSS("clip-path", /^inset/);
		await expect(dialog).toHaveCSS("transform", "none");
		await expect(pencil).toBeHidden();
		await expect(frame).toHaveCSS("filter", /^drop-shadow\(/);
		await session.send("Input.dispatchTouchEvent", { type: end, touchPoints: [] });
	};
	await drag("touchCancel");
	await expect(dialog).toHaveCSS("clip-path", "none");
	await expect(pencil).toBeVisible();
	await expect(frame).toHaveCSS("filter", "none");
	await page.setViewportSize({ width: 844, height: 390 });
	await expect(dialog).toHaveCSS("width", "844px");
	await scroll.evaluate((element) => {
		element.scrollTop = element.scrollHeight;
	});
	await expect(dialog.getByText("会议纪要 18", { exact: true })).toBeInViewport();
	await expect(dialog.getByRole("button", { name: "关闭", exact: true })).toBeInViewport();
	await expect(dialog.getByRole("button", { name: "Bot 设置", exact: true })).toBeInViewport();
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(dialog).toHaveCSS("width", "390px");
	await drag("touchEnd");
	await expect(dialog).toHaveCount(0);
	await expect(trigger).toBeFocused();
	await openBotStatus(page);
	await page.goBack();
	await expect(dialog).toHaveCount(0);
	await expect(page).toHaveURL(/\/ai$/);
	await openBotStatus(page);
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
	await expect(trigger).toBeFocused();
});

test.describe("short desktop", () => {
	test.use({
		hasTouch: false,
		isMobile: false,
		userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0",
		viewport: { width: 1040, height: 600 },
	});
	test("short desktop windows retain the anchored status", async ({ page }) => {
		await isolateChat(page, { items: [message("busy-01", "正在核对", false, true)] });
		await page.goto("/ai");
		await openBotStatus(page);
		const dialog = page.getByRole("dialog", { name: "Bot 状态" });
		await expect(dialog).toBeVisible();
		await expect(dialog.locator("[data-bot-label] svg")).toBeVisible();
		await expect(dialog.getByRole("status")).toContainText("正在输入");
		await expect(dialog).not.toHaveAttribute("aria-modal", "true");
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "wide");
	});
});

test("a memory change replaces full-screen Bot status and returns directly to chat", async ({ page }) => {
	const change = { path: "/notes/visit.md", title: "见面地点", version: 1, previousVersion: 0 };
	const at = new Date().toISOString();
	await isolateChat(page);
	const record = {
		id: "update",
		kind: "memory",
		at,
		title: "下次见面",
		conversationId: conversation.id,
		botId: bot.id,
		memoryChanges: [change],
	};
	await page.route(`**/v1/bots/${bot.id}/status?**`, (route) =>
		route.fulfill({ json: { items: [], activity: [record], pending: [] } }),
	);
	await page.route("**/v1/memory/files/content?*", (route) =>
		route.fulfill({ json: { ...change, content: "楼下花园" } }),
	);
	await page.route("**/v1/memory/files/revisions?*", (route) =>
		route.fulfill({ json: { items: [{ version: 1, content: "楼下花园", by: "bot", at }] } }),
	);
	await page.goto("/ai");
	await openBotStatus(page);
	const status = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await status.getByRole("button", { name: /下次见面/ }).click();
	await expect(status).toHaveCount(0);
	await expect(page.getByText(change.title, { exact: true })).toBeInViewport();
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page.getByRole("button", { name: "Bot 状态", exact: true })).toBeVisible();
	await expect(page.getByText(change.title, { exact: true })).toHaveCount(0);
	await expect(page).toHaveURL(/\/ai$/);
});

test("Bot preferences load only on demand and return to an unsent draft", async ({ page }) => {
	const api = await isolateChat(page);
	let reads = 0;
	await page.route(`**/v1/bots/${bot.id}/soul`, (route) => {
		reads++;
		return route.fulfill({ json: { content: "只考虑直飞航班" } });
	});
	const plan = {
		conversationId: conversation.id,
		botId: bot.id,
		status: "active",
		timezone: "Asia/Shanghai",
		nextRunAt: new Date(Date.now() + 60_000).toISOString(),
	};
	await page.route("**/v1/schedules", (route) =>
		route.fulfill({
			json: {
				items: [
					{ ...plan, id: "once", kind: "once", title: "值机" },
					{ ...plan, id: "repeat", kind: "daily", title: "查机票" },
				],
			},
		}),
	);
	await page.goto("/ai");
	await openBotStatus(page);
	const dialog = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await expect(dialog.getByRole("radio", { name: "动态" })).toBeChecked();
	await expect(dialog.getByText("值机", { exact: true })).toHaveCount(0);
	await expect(dialog.getByText("查机票", { exact: true })).toHaveCount(0);
	expect(reads).toBe(0);
	await dialog.getByRole("radio", { name: "设定" }).click();
	await expect(dialog.getByText("只考虑直飞航班")).toBeVisible();
	await dialog.getByRole("button", { name: "通过对话修改设定" }).click();
	await expect(dialog).toHaveCount(0);
	const input = page.getByRole("textbox", { name: /和 界面验收/ });
	await expect(input).toHaveValue("以后请你记住这个偏好：");
	await expect(input).toBeFocused();
	expect(api.sent).toEqual([]);
});

test("scrolling advances one activity window and stops at the end", async ({ page }) => {
	await isolateChat(page);
	const cursor = new Date(Date.now() - 7 * 86400_000).toISOString();
	const calls: Array<string | null> = [];
	await page.route(`**/v1/bots/${bot.id}/status?**`, (route) => {
		const params = new URL(route.request().url()).searchParams;
		const before = params.get("before");
		calls.push(before);
		const activity = Array.from({ length: before ? 1 : 18 }, (_, i) => ({
			...{ kind: "question", botId: bot.id, conversationId: conversation.id },
			at: new Date((before ? Date.parse(cursor) : Date.now()) - 60000 * (i + 1)).toISOString(),
			title: before ? "上周的访谈" : `本周的访谈 ${i}`,
			id: before ? "end" : String(i),
		}));
		return route.fulfill({ json: { items: [], pending: [], activity, nextBefore: before ? null : cursor } });
	});
	await page.goto("/ai");
	await openBotStatus(page);
	await expect(page.getByText("本周的访谈 0", { exact: true })).toBeVisible();
	expect(calls).toEqual([null]);
	await page.getByText("本周的访谈 17", { exact: true }).scrollIntoViewIfNeeded();
	await expect(page.getByText("上周的访谈", { exact: true })).toHaveCount(1);
	await expect(page.getByText("本周的访谈 17", { exact: true })).toBeInViewport();
	expect(calls).toEqual([null, cursor]);
});
