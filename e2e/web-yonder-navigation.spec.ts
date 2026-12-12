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

/** The AI page's Bot control: the in-flow list on a wide desktop, the header menu below it. */
function botPicker(page: Page) {
	return {
		inline: page.getByRole("navigation", { name: "切换 Bot" }),
		menu: page.getByRole("menu", { name: "切换 Bot" }),
	};
}

for (const width of [1440, 880, 390]) {
	test(`desktop Web at ${width}px opens the main Bot and switches without a message column`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await setup(page);
		await page.goto("/ai");
		const nav = page.getByRole("navigation").filter({ has: page.getByRole("button", { name: "AI", exact: true }) });
		await expect(nav.getByRole("button", { name: "AI", exact: true })).toHaveAttribute("aria-current", "page");
		// The rail's four tabs, first to last; People was retired from the rail with the paused area.
		expect((await nav.getByRole("list").getByRole("button").allTextContents()).filter(Boolean)).toEqual([
			"AI",
			"记忆",
			"灵感",
			"任务",
		]);
		// AI is a chat workspace, not a conversation list: there is no message column beside it.
		await expect(page.locator('[data-work-views-area="list"]')).toHaveCount(0);
		await expect(page.getByRole("log")).toBeVisible();
		const { inline, menu } = botPicker(page);
		const wide = width >= 1190;
		await expect(inline).toHaveCount(wide ? 1 : 0);
		const input = page.getByRole("textbox", { name: /(?:对|和) Yonder/ });
		await input.fill("先写下这段草稿");
		if (wide) {
			// The wide desktop lists the owner's Bots in flow, with the open one marked.
			expect(await inline.getByRole("button").allTextContents()).toEqual([
				"Yonder",
				"Willow 做饭管家",
				"Gizmo 记录问题和改进建议",
				"Misty",
				"管理 Bot",
			]);
			await expect(inline.getByRole("button", { name: /^Yonder$/ })).toHaveAttribute("aria-current", "page");
			await expect(inline.getByText("做饭管家", { exact: true })).toBeVisible();
			await expect(inline.getByText("访客 Bot", { exact: true })).toHaveCount(0);
		} else {
			const trigger = page.locator("[data-bot-switcher]");
			await expect(trigger).toBeVisible();
			await trigger.click();
			await expect(menu).toBeVisible();
			// The menu opens below its trigger, on screen; the page never scrolls sideways to show it.
			const box = await menu.boundingBox();
			const frameBox = await page.locator("[data-shell-frame]").boundingBox();
			const triggerBox = await trigger.boundingBox();
			if (!box || !frameBox || !triggerBox) throw new Error("Expected a measured Bot menu");
			expect(box.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
			expect(box.x).toBeGreaterThanOrEqual(frameBox.x - 1);
			expect(box.x).toBeLessThan(width);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
			const pickerColor = await menu.evaluate((node) => getComputedStyle(node).backgroundColor);
			const chatColor = await page.getByRole("main").evaluate((node) => getComputedStyle(node).backgroundColor);
			expect(pickerColor).toBe(chatColor);
			await expect(menu.getByRole("menuitemradio", { name: /^Yonder$/ })).toHaveAttribute("aria-checked", "true");
			await expect(menu.getByRole("menuitemradio", { name: /^Willow/ })).toBeVisible();
			await expect(menu.getByRole("menuitem", { name: "管理 Bot" })).toBeVisible();
			await expect(menu.getByText("访客 Bot", { exact: true })).toHaveCount(0);
			if (width === 880) {
				await page.screenshot({ path: info.outputPath("01-yonder-web-bots.png"), animations: "disabled" });
				await page.keyboard.press("Escape");
				await expect(menu).toHaveCount(0);
				await expect(trigger).toBeFocused();
				await trigger.click();
			}
		}
		if (wide) await inline.getByRole("button", { name: /^Willow/ }).click();
		else await menu.getByRole("menuitemradio", { name: /^Willow/ }).click();
		await expect(page).toHaveURL(/\/ai\/willow$/);
		await expect(page.getByRole("textbox", { name: /(?:对|和) Willow/ })).toBeVisible();
		if (!wide) {
			await page.locator("[data-bot-switcher]").click();
			await expect(menu.getByRole("menuitemradio", { name: /^Willow/ })).toHaveAttribute("aria-checked", "true");
			await expect(menu.getByRole("menuitemradio", { name: /^Yonder$/ })).not.toHaveAttribute("aria-checked", "true");
			await menu.getByRole("menuitemradio", { name: /^Yonder$/ }).click();
		} else {
			await inline.getByRole("button", { name: /^Yonder$/ }).click();
		}
		await expect(page.getByRole("textbox", { name: /(?:对|和) Yonder/ })).toHaveValue("先写下这段草稿");
		await openBotStatus(page);
		if (width === 390) await expect(page.getByRole("region", { name: "Bot 状态", exact: true })).toBeVisible();
		else await expect(page.getByRole("dialog", { name: "Bot 状态", exact: true })).toBeVisible();
	});
}

test("create Bot opens the existing form and adds the Bot to My Bots", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const posts = await setup(page);
	await page.goto("/me/bots");
	const mine = page.getByRole("region", { name: "我" });
	await expect(mine.getByRole("button", { name: /Willow/ })).toBeVisible();
	await expect(mine.getByRole("button", { name: /读书助手/ })).toHaveCount(0);
	await page.getByRole("button", { name: "创建 BOT", exact: true }).click();
	const dialog = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "创建", exact: true }) });
	await expect(dialog).toBeVisible();
	await dialog.getByRole("textbox").first().fill("读书助手");
	await page.screenshot({ path: info.outputPath("03-create-bot.png"), animations: "disabled" });
	await dialog.getByRole("button", { name: "创建", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page).toHaveURL(/\/me\/bots$/);
	await expect(mine.getByRole("button", { name: /读书助手/ })).toBeVisible();
	await expect(mine.getByRole("button", { name: /Willow/ })).toBeVisible();
	expect(posts).toMatchObject([{ displayName: "读书助手" }]);
	await mine.getByRole("button", { name: /读书助手/ }).click();
	await expect(page).toHaveURL(/\/me\/bots\/new-bot$/);
});

// Contacts is paused; restore this with it.
test.skip("Web contacts show friends and groups, and a group stays on Contacts", async ({ page }, info) => {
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

test("phone Web keeps the Liquid Lens bottom bar with three tabs and no messages tab", async ({ browser }) => {
	const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "zh-CN", serviceWorkers: "block" });
	try {
		const page = await ctx.newPage();
		await setup(page);
		await page.goto("/messages/main");
		await expect(page).toHaveURL(/\/ai$/);
		const bar = page.locator("[data-mobile-dock] nav[data-liquid-lens-bar]");
		await expect(bar).toHaveAttribute("aria-label", "主导航");
		await expect(bar.locator("ul[data-liquid-track] li")).toHaveCount(3);
		const cells = bar.locator("ul[data-liquid-track] li button");
		expect(await cells.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")))).toEqual([
			"AI",
			"记忆",
			"灵感",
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
		const compact = width === 390;
		await expect(detail).toHaveCount(0);
		await expect(dock).toHaveAttribute("aria-hidden", "true");
		// A wide or medium desktop chat reads at 840px; a compact window is narrower than that column.
		if (width !== 390) await expect(chat.getByRole("log")).toHaveCSS("width", "840px");
		else
			expect(
				await chat.getByRole("log").evaluate((node) => node.getBoundingClientRect().width < window.innerWidth),
			).toBe(true);
		const before = await chat.boundingBox();
		if (compact) {
			// A compact desktop opens Bot status as a covering page, not an anchored card.
			const statusPage = page.getByRole("region", { name: "Bot 状态", exact: true });
			await more.click();
			await expect(statusPage).toBeVisible();
			await expect(detail).toHaveCount(0);
			await expect(page.getByRole("button", { name: "Bot 设置", exact: true })).toBeVisible();
			// On this width the status control keeps its place in the chat header; the page has its own close.
			await expect(page.getByRole("button", { name: "关闭", exact: true })).toBeVisible();
			await page.getByRole("button", { name: "关闭", exact: true }).click();
			await expect(statusPage).toHaveCount(0);
			await expect(input).toHaveValue("测试草稿保留");
			return;
		}
		await more.click();
		await expect(detail).toBeVisible();
		await expect(more).toHaveAttribute("aria-expanded", "true");

		await expect(detail.getByRole("button", { name: "关闭", exact: true })).toHaveCount(0);
		await expect(detail).not.toHaveAttribute("aria-modal", "true");
		const box = await detail.boundingBox();
		const moreBox = await more.boundingBox();
		if (!box || !moreBox || !before) throw new Error("Expected visible chat and anchored status");
		const frameBox = await page.locator("[data-shell-frame]").boundingBox();
		expect(Math.abs(box.x + box.width - (frameBox ? frameBox.x + frameBox.width : 0))).toBeLessThan(16);
		expect(box.y).toBeGreaterThanOrEqual(moreBox.y + moreBox.height);
		expect(box.y).toBeLessThan(moreBox.y + moreBox.height + 48);
		expect(box.height).toBeLessThan(450);
		expect(box.x).toBeGreaterThanOrEqual(before.x);
		if (width === 1080) {
			// The glass name chip crosses the popover's left edge at this width.
			const name = await chat.locator("[data-chat-agent-name]").boundingBox();
			if (!name) throw new Error("Expected a measured Bot name");
			const overlap = name.x + name.width - box.x;
			expect(overlap).toBeGreaterThan(0);
			const point = { x: box.x + overlap / 2, y: name.y + name.height / 2 };
			expect(await detail.evaluate((panel, { x, y }) => panel.contains(document.elementFromPoint(x, y)), point)).toBe(
				true,
			);
		}
		await expect.poll(() => chat.boundingBox()).toEqual(before);
		await expect(dock).toHaveAttribute("aria-hidden", "true");
		await expect(detail.getByRole("button", { name: "Bot 设置", exact: true })).toBeVisible();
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

		await more.click();
		await page.reload();
		await expect(more).toBeVisible();
		await expect(detail).toHaveCount(0);
	});
}
