import { devices, expect, type Page, test } from "@playwright/test";
import type { Conversation, Member } from "@yonder/protocol";
import {
	bot,
	closeMyBots,
	conversation,
	isolateChat,
	message,
	openBotStatus,
	person,
	switchChatBot,
} from "./chat-fixture.ts";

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
	const posts: unknown[] = [];
	const contacts: Member[] = [cook, reviewer, notes, main];
	// Another owner's Bot: it must never list among my Bots.
	const foreign: Member = { ...secondary("foreign", "访客 Bot", "不应显示", "5"), ownerId: "not-the-owner" };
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
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [...contacts, foreign] } }));
	await page.route("**/v1/bots/*/status?*", (route) => {
		const current = new Date();
		const activity = [
			{ kind: "schedule", title: "整理菜谱", state: "reported", at: current.toISOString() },
			{
				kind: "memory",
				title: "偏好快手菜",
				at: current.toISOString(),
			},
		].map((entry, index) => ({ ...entry, id: `activity-${index}`, botId: cook.id, conversationId: cook.id }));
		return route.fulfill({ json: { activity, items: [], pending: [] } });
	});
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
		contacts.push(created);
		items.push(chat);
		await route.fulfill({ json: { bot: created, conversation: chat } });
	});
	return posts;
}

for (const width of [1440, 880, 390]) {
	test(`desktop Web at ${width}px opens the main Bot and switches without a message column`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await setup(page);
		await page.goto("/ai");
		const nav = page.getByRole("navigation").filter({ has: page.getByRole("button", { name: "聊天", exact: true }) });
		await expect(nav.getByRole("button", { name: "聊天", exact: true })).toHaveAttribute("aria-current", "page");
		expect((await nav.getByRole("list").getByRole("button").allTextContents()).filter(Boolean)).toEqual([
			"聊天",
			"记录",
			"持续关注",
			"人",
		]);
		// AI is a chat workspace, not a conversation list: there is no message column beside it.
		await expect(page.locator('[data-work-views-area="list"]')).toHaveCount(0);
		await expect(page.getByRole("log")).toBeVisible();
		const input = page.getByRole("textbox", { name: /(?:对|和) Yonder/ });
		await input.fill("先写下这段草稿");
		const directory = async () => {
			await page.getByRole("button", { name: "设置", exact: true }).click();
			await expect(page.getByRole("button", { name: "切换 Bot" })).toHaveCount(0);
			await page.getByRole("button", { name: "我的 Bot", exact: true }).click();
			await expect(page.locator("[data-settings-detail=bots] li button")).toHaveCount(4);
			await expect(page.getByRole("button", { name: /^打开与/ })).toHaveCount(0);
		};
		await directory();
		const selected = page.locator("[data-settings-detail=bots] [data-list-row][aria-current=true]");
		await expect(selected).toContainText("Yonder");
		const open = page.getByRole("button", { name: /^Willow/ });
		await expect(open).toBeInViewport();
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
		await expect(page.getByText("访客 Bot", { exact: true })).toHaveCount(0);
		await expect(page.getByText("做饭管家", { exact: true })).toBeVisible();
		if (width === 880)
			await page.screenshot({ path: info.outputPath("01-yonder-web-bots.png"), animations: "disabled" });
		await closeMyBots(page);
		await switchChatBot(page, cook.displayName);
		await expect(page).toHaveURL(/\/ai\/willow$/);
		await expect(page.getByRole("textbox", { name: /(?:对|和) Willow/ })).toBeVisible();
		await directory();
		await expect(selected).toContainText("Willow");
		await closeMyBots(page);
		await switchChatBot(page, main.displayName);
		await expect(page.getByRole("textbox", { name: /(?:对|和) Yonder/ })).toHaveValue("先写下这段草稿");
		await openBotStatus(page);
		await expect(page.getByRole("dialog", { name: "Bot 状态", exact: true })).toBeVisible();
	});
}

test("create Bot opens the existing form and adds the Bot to My Bots", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const posts = await setup(page);
	await page.goto("/me/bots");
	const mine = page.getByRole("region", { name: "我" });
	await expect(mine.getByRole("button", { name: /^Willow/ })).toBeVisible();
	await expect(mine.getByRole("button", { name: /^读书助手/ })).toHaveCount(0);
	await page.getByRole("button", { name: "创建 BOT", exact: true }).click();
	const dialog = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "创建", exact: true }) });
	await expect(dialog).toBeVisible();
	await dialog.getByRole("textbox").first().fill("读书助手");
	await page.screenshot({ path: info.outputPath("03-create-bot.png"), animations: "disabled" });
	await dialog.getByRole("button", { name: "创建", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page).toHaveURL(/\/me\/bots$/);
	await expect(mine.getByRole("button", { name: /^读书助手/ })).toBeVisible();
	await expect(mine.getByRole("button", { name: /^Willow/ })).toBeVisible();
	expect(posts).toMatchObject([{ displayName: "读书助手" }]);
	await mine.getByRole("button", { name: /^读书助手/ }).click();
	await expect(page).toHaveURL(/\/me\/bots\/new-bot$/);
});

test("Web contacts show friends and groups, and a group stays on Contacts", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await setup(page);
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [friend, main, cook] } }));
	await page.goto("/contacts");
	await expect(page).toHaveURL(/\/people\/contacts$/);
	const list = page.locator('[data-work-views-area="list"]');
	await expect(list.getByRole("button", { name: /知夏/ })).toBeVisible();
	await expect(list.getByRole("button", { name: "周末读书会", exact: true })).toBeVisible();
	await expect(list.getByText("我的 Bot", { exact: true })).toHaveCount(0);
	await expect(list.getByText("Willow", { exact: true })).toHaveCount(0);
	await list.getByRole("button", { name: "周末读书会", exact: true }).click();
	await expect(page.getByRole("textbox", { name: /周末读书会/ })).toBeVisible();
	await expect(page.getByRole("navigation").getByRole("button", { name: "人", exact: true })).toHaveAttribute(
		"aria-current",
		"page",
	);
	await expect(page.getByRole("radio", { name: "联系人" })).toBeChecked();
	await page.mouse.move(65, 510);
	await page.screenshot({ path: info.outputPath("02-web-contacts.png"), animations: "disabled" });
});

test("phone Web keeps the Liquid Lens bottom bar with four tabs and no messages tab", async ({ browser }) => {
	const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "zh-CN", serviceWorkers: "block" });
	try {
		const page = await ctx.newPage();
		await setup(page);
		await page.goto("/messages/main");
		await expect(page).toHaveURL(/\/ai$/);
		const bar = page.locator("[data-mobile-dock] nav[data-liquid-lens-bar]");
		await expect(bar).toHaveAttribute("aria-label", "主导航");
		await expect(bar.locator("ul[data-liquid-track] li")).toHaveCount(4);
		const cells = bar.locator("ul[data-liquid-track] li button");
		expect(await cells.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")))).toEqual([
			"聊天",
			"记录",
			"持续关注",
			"人",
		]);
		await expect(cells.first()).toHaveAttribute("aria-current", "page");
		await expect(cells.first().locator(".bot-tab-avatar")).toBeVisible();
		await expect(bar.getByRole("button", { name: "消息", exact: true })).toHaveCount(0);
		await expect(page.locator("[data-web-bot-switcher]")).toHaveCount(0);
	} finally {
		await ctx.close();
	}
});

for (const width of [1440, 1080, 390]) {
	test(`Web uses the same compact anchored surface for Bot list and status at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await page.emulateMedia({ reducedMotion: "reduce" });
		await setup(page);
		await page.goto("/ai/willow");
		const chat = page.getByRole("main");
		const input = page.getByRole("textbox", { name: /(?:对|和) Willow/ });
		if (width === 390) await input.fill("测试草稿保留");
		const dock = page.locator("[data-detail-dock]");
		const more = page.getByRole("button", { name: "Bot 状态", exact: true });
		const detail = page.getByRole("dialog", { name: "Bot 状态", exact: true });

		await expect(detail).toHaveCount(0);
		await expect(dock).toHaveAttribute("aria-hidden", "true");
		// A wide or medium desktop chat reads at 840px; a compact window is narrower than that column.
		if (width !== 390) await expect(chat.getByRole("log")).toHaveCSS("width", "840px");
		else
			expect(
				await chat.getByRole("log").evaluate((node) => node.getBoundingClientRect().width < window.innerWidth),
			).toBe(true);
		const before = await chat.boundingBox();
		await more.click();
		await expect(detail).toBeVisible();
		await expect(more).toHaveAttribute("aria-expanded", "true");

		await expect(detail.getByRole("button", { name: "关闭", exact: true })).toHaveCount(0);
		await expect(detail).not.toHaveAttribute("aria-modal", "true");
		const box = await detail.boundingBox();
		const moreBox = await more.boundingBox();
		if (!box || !moreBox || !before) throw new Error("Expected visible chat and anchored status");
		expect(box.x + box.width / 2).toBeCloseTo(moreBox.x + moreBox.width / 2, 0);
		expect(box.y).toBeGreaterThanOrEqual(moreBox.y + moreBox.height);
		expect(box.y).toBeLessThan(moreBox.y + moreBox.height + 48);
		expect(box.height).toBeLessThan(450);
		expect(box.x).toBeGreaterThanOrEqual(before.x);
		expect(box.x + box.width).toBeLessThanOrEqual(before.x + before.width);
		await expect(detail).toBeInViewport({ ratio: 1 });
		await detail.getByRole("button", { name: "基本资料", exact: true }).click({ trial: true });
		await expect.poll(() => chat.boundingBox()).toEqual(before);
		await expect(dock).toHaveAttribute("aria-hidden", "true");
		await expect(detail.getByRole("button", { name: "基本资料", exact: true })).toBeVisible();
		await expect(detail.getByText("@willow", { exact: true })).toHaveCount(0);
		await expect(detail.getByText(/整理菜谱/)).toBeVisible();
		await page.screenshot({ path: info.outputPath(`web-chat-more-${width}.png`), animations: "disabled" });
		await page.keyboard.press("Escape");
		await expect(detail).toHaveCount(0);
		await expect(more).toBeFocused();
		await more.click();
		await more.click();
		await expect(detail).toHaveCount(0);
		await expect(more).toHaveAttribute("aria-expanded", "false");
		await expect(more).toBeFocused();
		await more.click();
		await input.click();
		await expect(detail).toHaveCount(0);
		await expect(input).toBeFocused();
		if (width === 390) await expect(input).toHaveValue("测试草稿保留");

		await more.click();
		await page.reload();
		await expect(more).toBeVisible();
		await expect(detail).toHaveCount(0);
	});
}
