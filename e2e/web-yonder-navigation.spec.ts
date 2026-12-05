import { devices, expect, type Page, test } from "@playwright/test";
import type { Conversation, Member } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotStatus, person } from "./chat-fixture.ts";

const main = { ...bot, displayName: "Yonder", avatarColor: "2" };
const secondary = (id: string, displayName: string, botRoleLabel: string, avatarColor: string): Member => ({
	...main,
	id,
	handle: id,
	displayName,
	botRoleLabel,
	avatarColor,
	isDefault: false,
});
const cook = secondary("willow", "Willow", "做饭管家", "3");
const reviewer = secondary("gizmo", "Gizmo", "记录问题和改进建议", "4");
const notes = secondary("misty", "Misty", "", "6");
const foreign = { ...secondary("foreign", "访客 Bot", "不应显示", "5"), ownerId: "not-the-owner" };
const friend = { ...person, id: "friend", handle: "zhixia", displayName: "知夏", avatarColor: "5" };

function direct(member: Member, id = member.id): Conversation {
	return {
		...conversation,
		id,
		isPrimary: member.isDefault,
		pinned: member.isDefault,
		members: [person, member].map(({ id, kind, handle, displayName, avatarColor, avatarUrl }) => ({
			memberId: id,
			kind,
			handle,
			displayName,
			avatarColor,
			avatarUrl,
		})),
	};
}
const group = { ...direct(friend, "study-group"), kind: "group", title: "周末读书会", ownerId: person.id } as const;

async function setup(page: Page) {
	const items = [direct(cook), direct(main, conversation.id), direct(reviewer), direct(notes), direct(friend), group];
	const members = [reviewer, friend, cook, foreign, notes, main];
	const posts: unknown[] = [];
	await isolateChat(page);
	await page.route("**/v1/me", (route) =>
		route.fulfill({
			json: {
				member: person,
				bot: main,
				hasPassword: true,
				signInMethods: [],
				settings: { locale: "zh-CN", theme: "light" },
			},
		}),
	);
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items } }));
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: members } }));
	await page.route("**/v1/conversations/*/messages?*", async (route) => {
		const id = new URL(route.request().url()).pathname.split("/").at(-2);
		const body =
			id === group.id
				? "好，周六下午三点见。"
				: id === cook.id
					? "好，我会把这周想做的三道菜放一起。"
					: "下午好。想先整理哪件事？";
		await route.fulfill({
			json: {
				items: [
					{ ...message("mock-01", "帮我把周末的计划理一理。", true), conversationId: id },
					{ ...message("mock-02", body), conversationId: id, senderId: id === cook.id ? cook.id : main.id },
				],
				hasMore: false,
				nextCursor: null,
			},
		});
	});
	await page.route("**/v1/bots", async (route) => {
		const payload = route.request().postDataJSON();
		posts.push(payload);
		const created = secondary("new-bot", payload.displayName, "", "1");
		const chat = direct(created);
		members.push(created);
		items.push(chat);
		await route.fulfill({ json: { bot: created, conversation: chat } });
	});
	return posts;
}

for (const width of [1440, 880, 390]) {
	test(`desktop Web at ${width}px opens the main Bot and switches without a message column`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await setup(page);
		await page.goto("/messages");
		const nav = page.getByRole("navigation").filter({ has: page.getByRole("button", { name: "Yonder", exact: true }) });
		await expect(nav.getByRole("button", { name: "Yonder", exact: true })).toHaveAttribute("aria-current", "page");
		expect((await nav.getByRole("list").getByRole("button").allTextContents()).filter(Boolean).slice(0, 2)).toEqual([
			"Yonder",
			"联系人",
		]);
		await expect(nav.locator("[data-web-bot-tab] .bot-tab-avatar")).toBeVisible();
		await expect(page.locator('[data-work-views-area="list"]')).toHaveCount(0);
		const toggle = page.getByRole("button", { name: "我的 Bot", exact: true });
		await expect(toggle).toBeVisible();
		const input = page.getByRole("textbox", { name: /对 Yonder/ });
		await input.fill("先写下这段草稿");
		await toggle.click();
		const picker = page.getByRole("region", { name: "我的 Bot" });
		await expect(picker.getByRole("listitem")).toHaveCount(4);
		const box = await picker.boundingBox();
		expect((box?.x ?? width) + (box?.width ?? 1)).toBeLessThan(width);
		expect(box?.width).toBeLessThan(310);
		const pickerColor = await picker.evaluate((node) => getComputedStyle(node).backgroundColor);
		const chatColor = await page.getByRole("main").evaluate((node) => getComputedStyle(node).backgroundColor);
		expect(pickerColor).toBe(chatColor);
		const selected = picker.locator("button[aria-current=true]");
		await expect(selected).toHaveText(/Yonder/);
		await expect(selected).toHaveClass(/bg-\[var\(--color-bg-selected\)\]/);
		await expect(selected).toHaveText("Yonder");
		await expect(picker.getByRole("listitem").first()).toContainText("Yonder");
		await expect(picker.getByText("做饭管家", { exact: true })).toBeVisible();
		await expect(picker.getByText("AI", { exact: true })).toHaveCount(0);
		await expect(picker.getByText("访客 Bot", { exact: true })).toHaveCount(0);
		if (width === 1440) {
			await input.fill("");
			await toggle.click();
			await expect(picker).toBeVisible();
			await page.mouse.move(65, 510);
			await page.screenshot({ path: info.outputPath("01-yonder-web-bots.png"), animations: "disabled" });
			await page.keyboard.press("Escape");
			await expect(toggle).toBeFocused();
			await input.fill("先写下这段草稿");
			await toggle.click();
		}
		await picker.getByRole("button", { name: /Willow/ }).click();
		await expect(picker).toHaveCount(0);
		await expect(page).toHaveURL(/\/messages\/willow$/);
		await expect(page.getByRole("textbox", { name: /对 Willow/ })).toBeVisible();
		await toggle.click();
		await expect(selected).toHaveText(/Willow/);
		await expect(picker.getByRole("button", { name: "Yonder", exact: true })).not.toHaveAttribute(
			"aria-current",
			"true",
		);
		await picker.getByRole("button", { name: /Yonder/ }).click();
		await expect(input).toHaveValue("先写下这段草稿");
		await openBotStatus(page);
		await expect(page.getByRole("region", { name: "Bot 状态", exact: true })).toBeVisible();
	});
}

test("create Bot opens the existing form and navigates to the newly created chat", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const posts = await setup(page);
	await page.goto("/messages/main");
	await page.getByRole("button", { name: "我的 Bot", exact: true }).click();
	await page.getByRole("button", { name: "创建 BOT", exact: true }).click();
	const dialog = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "创建", exact: true }) });
	await expect(dialog).toBeVisible();
	await dialog.getByRole("textbox").first().fill("读书助手");
	await page.screenshot({ path: info.outputPath("03-create-bot.png"), animations: "disabled" });
	await dialog.getByRole("button", { name: "创建", exact: true }).click();
	await expect(page).toHaveURL(/\/messages\/new-bot$/);
	await expect(page.getByRole("textbox", { name: /对 读书助手/ })).toBeVisible();
	expect(posts).toMatchObject([{ displayName: "读书助手" }]);
});

test("Web contacts show friends and groups, and a group stays on Contacts", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await setup(page);
	await page.goto("/contacts");
	const list = page.locator('[data-work-views-area="list"]');
	await expect(list.getByRole("button", { name: /知夏/ })).toBeVisible();
	await expect(list.getByRole("button", { name: "周末读书会", exact: true })).toBeVisible();
	await expect(list.getByText("我的 Bot", { exact: true })).toHaveCount(0);
	await expect(list.getByText("Willow", { exact: true })).toHaveCount(0);
	await list.getByRole("button", { name: "周末读书会", exact: true }).click();
	await expect(page.getByRole("textbox", { name: /周末读书会/ })).toBeVisible();
	await expect(page.getByRole("navigation").getByRole("button", { name: "联系人", exact: true })).toHaveAttribute(
		"aria-current",
		"page",
	);
	await page.mouse.move(65, 510);
	await page.screenshot({ path: info.outputPath("02-web-contacts.png"), animations: "disabled" });
});

test("phone Web keeps its bottom navigation and original messages entry", async ({ browser }) => {
	const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "zh-CN", serviceWorkers: "block" });
	try {
		const page = await ctx.newPage();
		await setup(page);
		await page.goto("/messages/main");
		await expect(
			page.locator("[data-mobile-dock] nav").getByRole("button", { name: "Yonder", exact: true }),
		).toBeVisible();
		await expect(
			page.locator("[data-mobile-dock] nav").getByRole("button", { name: "消息", exact: true }),
		).toBeVisible();
		await expect(page.locator("[data-web-bot-switcher]")).toHaveCount(0);
	} finally {
		await ctx.close();
	}
});

test("wide Web uses a reading column and opens the side pane only on demand", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await setup(page);
	await page.goto("/messages/willow");
	const input = page.getByRole("textbox", { name: /对 Willow/ });
	const chat = page.getByRole("main");
	const log = chat.getByRole("log");
	const dock = page.locator("[data-detail-dock]");
	const detail = page.getByRole("region", { name: "Bot 状态", exact: true });
	await expect(input).toBeVisible();
	await expect(detail).toHaveCount(0);
	await expect(dock).toHaveCSS("width", "0px");
	await expect(log).toHaveCSS("width", "680px");
	await expect(chat.locator("[data-native-composer] > div")).toHaveCSS("width", "680px");
	const closed = await chat.boundingBox();
	if (!closed) throw new Error("Expected a visible chat");
	expect(closed.x + closed.width).toBeGreaterThan(1425);
	await page.mouse.move(46, 580);
	await page.screenshot({ path: info.outputPath("01-wide-closed.png"), animations: "disabled" });
	await openBotStatus(page);
	await expect(detail).toBeVisible();
	await expect(dock).toHaveCSS("width", "320px");
	await expect(page.locator("[data-detail-floating]")).toHaveCount(0);
	await expect(log).toHaveCSS("width", "680px");
	await expect(chat.locator("[data-native-composer] > div")).toHaveCSS("width", "680px");
	const side = await dock.boundingBox();
	const opened = await chat.boundingBox();
	if (!side || !opened) throw new Error("Expected inline side and chat bounds");
	expect(opened.x + opened.width).toBeLessThan(side.x);
	await page.mouse.move(46, 580);
	await page.screenshot({ path: info.outputPath("02-wide-side-by-side.png"), animations: "disabled" });
	await dock.getByRole("button", { name: "关闭", exact: true }).click();
	await expect(detail).toHaveCount(0);
	await expect(dock).toHaveCSS("width", "0px");
	await expect.poll(() => chat.boundingBox()).toEqual(closed);
});

for (const width of [1080, 880, 390]) {
	test(`Web uses a dismissible overlay only when opened at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await page.emulateMedia({ reducedMotion: "reduce" });
		await setup(page);
		await page.goto("/messages/willow");
		const floating = page.getByRole("dialog", { name: "Bot 状态", exact: true });
		const chat = page.locator('main[data-work-views-area="content"]');
		const input = page.getByRole("textbox", { name: /对 Willow/ });
		await input.fill("切换详情时保留草稿");
		await expect(floating).toHaveCount(0);
		const before = await chat.boundingBox();
		await openBotStatus(page);
		await expect(floating).toBeVisible();
		await expect(floating).toHaveAttribute("aria-modal", "true");
		await expect.poll(() => chat.boundingBox()).toEqual(before);
		if (width === 1080) {
			const box = await floating.boundingBox();
			if (!box || !before) throw new Error("Expected both the chat and its overlay");
			expect(box.x).toBeGreaterThan(before.x);
			expect(box.x).toBeLessThan(before.x + before.width);
			await page.mouse.move(46, 580);
			await page.screenshot({ path: info.outputPath("03-narrow-overlay.png"), animations: "disabled" });
		}
		await page.keyboard.press("Escape");
		await expect(floating).toHaveCount(0);
		await expect(input).toHaveValue("切换详情时保留草稿");
		await openBotStatus(page);
		await floating.getByRole("button", { name: "关闭", exact: true }).click();
		await expect(floating).toHaveCount(0);
	});
}

test("a previously opened side pane does not spontaneously become a floating window", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await setup(page);
	await page.goto("/messages/willow");
	const detail = page.getByRole("region", { name: "Bot 状态", exact: true });
	const floating = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await openBotStatus(page);
	await expect(detail).toBeVisible();
	await page.setViewportSize({ width: 1080, height: 900 });
	await expect(detail).toHaveCount(0);
	await expect(floating).toHaveCount(0);
	await openBotStatus(page);
	await expect(floating).toBeVisible();
	await page.reload();
	await expect(page.getByRole("textbox", { name: /对 Willow/ })).toBeVisible();
	await expect(floating).toHaveCount(0);
	await openBotStatus(page);
	await expect(floating).toBeVisible();
});
