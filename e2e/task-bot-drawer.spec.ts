import { devices, expect, type Page, test } from "@playwright/test";
import { bodies, bot, conversation, isolateChat, message } from "./chat-fixture.ts";

const itemPreset = "帮我做一件事：";
const schedulePreset = "帮我安排一个定时任务：";
const composerName = /^(?:对|和) 界面验收/;
const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

/**
 * 「+」 is one button on both segments (2026-11-24, Meta Muse as the reference): it asks the main Bot
 * with the sentence the segment starts, so a test only has to click it.
 */
async function openPreset(page: Page) {
	await page.getByRole("button", { name: "新建", exact: true }).click();
}

async function swipe(page: Page, x: number, y: number, dy: number) {
	const session = await page.context().newCDPSession(page);
	try {
		await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
		for (const fraction of [0.25, 0.5, 0.75, 1]) {
			await session.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [{ x, y: y + dy * fraction }],
			});
		}
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	} finally {
		await session.detach();
	}
}

test.describe("phone", () => {
	test.use({
		...phone,
		reducedMotion: "reduce",
	});

	test("expanding a page draft stays with the selected secondary Bot", async ({ page }) => {
		const api = await isolateChat(page);
		const other = { ...bot, id: "other", displayName: "Willow", isDefault: false };
		const chat = {
			...conversation,
			id: "willow-chat",
			isPrimary: false,
			members: conversation.members.map((member) =>
				member.kind === "bot" ? { ...member, memberId: other.id, displayName: other.displayName } : member,
			),
		};
		await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [other] } }));
		await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, chat] } }));
		const body = "这里只属于 Willow";
		await page.route("**/v1/conversations/willow-chat/messages*", (route) =>
			route.fulfill({
				json: {
					items: [{ ...message("willow-1", body), senderId: other.id, conversationId: chat.id }],
					nextCursor: null,
					hasMore: false,
				},
			}),
		);
		await page.goto("/ai/willow-chat");
		await expect(page.getByRole("log")).toContainText(body);
		await page.getByRole("button", { name: "记忆", exact: true }).tap();
		await page.getByRole("textbox", { name: /和 Willow/ }).tap();
		const sheet = page.getByRole("dialog", { name: other.displayName });
		await expect(sheet.getByRole("log")).toContainText(body);
		await expect(sheet.getByRole("textbox")).toBeFocused();
		await sheet.getByRole("textbox").fill("下一次再讨论");
		await sheet.getByRole("button", { name: "展开 Willow 对话" }).press("Enter");
		await expect(page).toHaveURL(/\/ai\/willow-chat$/);
		await expect(page.getByRole("textbox", { name: /和 Willow/ })).toHaveValue("下一次再讨论");
		await page.route("**/v1/bots/other/soul", (route) => route.fulfill({ json: { content: "多给实例" } }));
		await page.getByRole("button", { name: "Bot 状态", exact: true }).click();
		await page.getByRole("radio", { name: "设定" }).click();
		await expect(page.getByText("多给实例")).toBeVisible();
		await page.getByRole("button", { name: "通过对话修改设定" }).click();
		await expect(page.getByRole("textbox", { name: /和 Willow/ })).toHaveValue("下一次再讨论");
		await expect(page).toHaveURL(/\/ai\/willow-chat$/);
		expect(api.sent).toEqual([]);
	});

	test("prompt preview follows the main Bot flow and supports swipe in both directions", async ({ page }, info) => {
		const api = await isolateChat(page);
		await page.goto("/tasks/scheduled");
		const drawer = page.getByRole("dialog", { name: bot.displayName, exact: true });
		const input = drawer.getByRole("textbox", { name: composerName });
		const handle = drawer.getByRole("button", { name: `展开 ${bot.displayName} 对话` });
		// The first phone cell is the main Bot's tab; its visible label is the Bot's avatar (the name
		// is left to the chat's own header).
		const botTab = () => page.getByRole("navigation", { name: "主导航" }).getByRole("button").first();
		await openPreset(page);
		await expect(page).toHaveURL(/\/tasks\/scheduled$/);
		await expect(input).toHaveValue(schedulePreset);
		await expect(drawer.getByText(bodies.question, { exact: true })).toBeVisible();
		const identity = drawer.locator("[data-chat-agent-title]");
		await expect(identity.locator("[data-avatar-fallback]")).toBeVisible();
		await expect(identity.locator("[data-chat-agent-avatar]")).toHaveAttribute("title", bot.displayName);
		await expect(
			drawer
				.getByRole("button", { name: "关闭", exact: true })
				.and(page.locator("button:not([data-overlay-backdrop])")),
		).toHaveCount(0);
		await expect(drawer.getByRole("button", { name: "设置", exact: true })).toHaveCount(0);
		const box = await drawer.boundingBox();
		const viewport = page.viewportSize();
		if (!box || !viewport) throw new Error("The mobile prompt preview must be visible in the viewport");
		expect(box.height / viewport.height).toBeCloseTo(0.77, 2);
		expect(box.y + box.height).toBeCloseTo(viewport.height, 0);
		await page.screenshot({ path: info.outputPath("mobile-preview.png"), animations: "disabled", scale: "css" });

		// Start and end in the exposed scrim, so the swipe cannot turn into a click on the handle.
		await swipe(page, viewport.width / 2, box.y / 4, box.y / 2);
		await expect(drawer).toHaveCount(0);
		await expect(page).toHaveURL(/\/tasks\/scheduled$/);
		// The 「任务」 segment starts an item sentence instead, from the same button.
		await page.getByRole("radiogroup", { name: "任务" }).getByRole("radio", { name: "任务", exact: true }).click();
		await expect(page).toHaveURL(/\/tasks$/);
		await openPreset(page);
		await expect(input).toHaveValue(itemPreset);

		const body = `${itemPreset}每周五提醒我写周报`;
		await input.fill(body);
		const grip = await handle.boundingBox();
		if (!grip) throw new Error("The mobile prompt preview must have a visible drag handle");
		const x = grip.x + grip.width / 2;
		const y = grip.y + grip.height / 2;
		await swipe(page, x, y, -128);
		await expect(page).toHaveURL(/\/ai$/);
		await expect(drawer).toHaveCount(0);
		await expect(botTab()).toHaveAttribute("aria-current", "page");
		// The main Bot is a tab root: the chat's own header (menu, Bot identity) rather than the frame's.
		await expect(
			page.locator("[data-conversation-header]").getByRole("button", { name: "菜单", exact: true }),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Bot 状态", exact: true })).toBeVisible();
		await expect(page.getByRole("textbox", { name: composerName })).toHaveValue(body);
		expect(api.sent).toEqual([]);
		await page.screenshot({ path: info.outputPath("mobile-main-tab.png"), animations: "disabled", scale: "css" });

		await page.goBack();
		await expect(page).toHaveURL(/\/tasks$/);
		// The draft already has words, so the preset never overwrites it.
		await openPreset(page);
		await expect(input).toHaveValue(body);
		const sent = page.waitForRequest(
			(request) =>
				request.method() === "POST" &&
				new URL(request.url()).pathname === `/v1/conversations/${conversation.id}/messages`,
		);
		await drawer.getByRole("button", { name: "发送", exact: true }).click();
		await sent;
		await expect(drawer.getByRole("log").getByText(body, { exact: true })).toBeVisible();
		await expect(page).toHaveURL(/\/tasks$/);
		expect(api.sent).toEqual([expect.objectContaining({ body, type: "text" })]);
		await page.keyboard.press("Escape");
		await expect(drawer).toHaveCount(0);
		// Tasks is a pushed page on a phone (no tab bar): Back returns to the main Bot's chat.
		await page.getByRole("button", { name: "返回", exact: true }).click();
		await expect(page).toHaveURL(/\/ai$/);
		await expect(botTab()).toHaveAttribute("aria-current", "page");
		await expect(page.getByRole("log").getByText(body, { exact: true })).toBeVisible();
	});

	test("「+」 starts the sentence of the segment on screen and never sends it", async ({ page }) => {
		const api = await isolateChat(page);
		await page.goto("/tasks");
		const drawer = page.getByRole("dialog", { name: bot.displayName, exact: true });
		await openPreset(page);
		await expect(page).toHaveURL(/\/tasks$/);
		await expect(drawer.getByRole("textbox", { name: composerName })).toHaveValue(itemPreset);
		// Leaving the preview restores the empty draft, so the other segment starts its own sentence.
		await page.keyboard.press("Escape");
		await expect(drawer).toHaveCount(0);
		await page.getByRole("radio", { name: "持续关注", exact: true }).click();
		await expect(page).toHaveURL(/\/tasks\/scheduled$/);
		await openPreset(page);
		await expect(drawer.getByRole("textbox", { name: composerName })).toHaveValue(schedulePreset);
		await drawer.getByRole("button", { name: `展开 ${bot.displayName} 对话` }).press("Enter");
		await expect(page).toHaveURL(/\/ai$/);
		await expect(page.getByRole("textbox", { name: composerName })).toHaveValue(schedulePreset);
		expect(api.sent).toEqual([]);
	});

	test("a typed main Bot draft is left exactly as it is", async ({ page }) => {
		const api = await isolateChat(page);
		await page.goto("/messages/main");
		const original = "留在主 Bot 里的未发送草稿";
		await page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ }).fill(original);
		// Tasks have no phone tab; the left menu is the way in.
		await page.getByRole("button", { name: "菜单", exact: true }).click();
		await page.locator("[data-phone-sidebar]").getByText("全部任务", { exact: true }).click();
		await expect(page).toHaveURL(/\/tasks$/);
		await openPreset(page);
		await expect(page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ })).toHaveValue(original);
		expect(api.sent).toEqual([]);
	});
});

test.describe("desktop", () => {
	test.use({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });

	for (const [segment, phrase] of [
		["持续关注", schedulePreset],
		["事项", itemPreset],
	] as const) {
		test(`「+」 on 「${segment}」 fills the main Bot composer in the desktop layout`, async ({ page }, info) => {
			const api = await isolateChat(page);
			await page.goto(segment === "持续关注" ? "/tasks/scheduled" : "/tasks");
			await openPreset(page);
			// A wide desktop fills the chat composer that is already beside the list: the page stays.
			await expect(page).toHaveURL(/\/tasks(?:\/scheduled)?$/);
			await expect(page.locator('[data-layout-mode="wide"]')).toBeVisible();
			await expect(page.getByRole("textbox", { name: composerName })).toHaveValue(phrase);
			await expect(page.getByRole("button", { name: "任务", exact: true })).toBeVisible();
			expect(api.sent).toEqual([]);
			await page.screenshot({ path: info.outputPath(`desktop-main-bot-${segment}.png`), animations: "disabled" });
		});
	}
});
