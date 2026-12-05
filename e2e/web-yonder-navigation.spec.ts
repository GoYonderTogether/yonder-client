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
		await expect(page.getByRole("dialog", { name: "Bot 状态", exact: true })).toBeVisible();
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

for (const width of [1440, 1080, 390]) {
	test(`Web uses the same compact anchored surface for Bot list and status at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await page.emulateMedia({ reducedMotion: "reduce" });
		await setup(page);
		await page.goto("/messages/willow");
		const chat = page.getByRole("main");
		const input = page.getByRole("textbox", { name: /对 Willow/ });
		if (width === 390) await input.fill("测试草稿保留");
		const dock = page.locator("[data-detail-dock]");
		const more = page.getByRole("button", { name: "Bot 状态", exact: true });
		const toggle = page.getByRole("button", { name: "我的 Bot", exact: true });
		const picker = page.getByRole("region", { name: "我的 Bot", exact: true });
		const detail = page.getByRole("dialog", { name: "Bot 状态", exact: true });
		await expect(detail).toHaveCount(0);
		await expect(dock).toHaveAttribute("aria-hidden", "true");
		if (width !== 390) await expect(chat.getByRole("log")).toHaveCSS("width", "680px");
		const before = await chat.boundingBox();

		await toggle.click();
		await expect(picker).toBeVisible();
		const styling = async (node: typeof picker) =>
			node.evaluate((el) => {
				const style = getComputedStyle(el);
				return [style.backgroundColor, style.borderRadius, style.boxShadow, style.width];
			});
		const pickerStyling = await styling(picker);
		await more.click();
		await expect(picker).toHaveCount(0);
		await expect(detail).toBeVisible();
		await expect(more).toHaveAttribute("aria-expanded", "true");
		const profile = detail.getByRole("button", { name: "Bot 设置", exact: true });
		const profileBounds = await profile.boundingBox();
		const closeBounds = await detail.getByRole("button", { name: "关闭", exact: true }).boundingBox();
		if (!profileBounds || !closeBounds) throw new Error("Missing Bot profile or close button");
		expect(Math.abs(profileBounds.y - closeBounds.y)).toBeLessThan(8);
		expect(profileBounds.x + profileBounds.width).toBeLessThanOrEqual(closeBounds.x);
		await expect(detail).not.toHaveAttribute("aria-modal", "true");
		expect(await styling(detail)).toEqual(pickerStyling);
		const box = await detail.boundingBox();
		const anchor = await more.boundingBox();
		if (!box || !anchor || !before) throw new Error("Expected visible chat and anchored status");
		expect(box.x + box.width).toBeCloseTo(anchor.x + anchor.width, 0);
		expect(box.y).toBeGreaterThanOrEqual(anchor.y + anchor.height);
		expect(box.height).toBeLessThan(450);
		expect(box.x).toBeGreaterThanOrEqual(before.x);
		await expect.poll(() => chat.boundingBox()).toEqual(before);
		await expect(dock).toHaveAttribute("aria-hidden", "true");
		await expect(detail.getByRole("button", { name: "Bot 设置", exact: true })).toBeVisible();
		if (width !== 390) {
			await expect(detail.getByText("@willow", { exact: true })).toBeVisible();
			await expect(detail.getByText(/整理菜谱/)).toBeVisible();
			await page.mouse.move(46, 580);
			await page.screenshot({ path: info.outputPath(`web-chat-more-${width}.png`), animations: "disabled" });
		}
		await page.keyboard.press("Escape");
		await expect(detail).toHaveCount(0);
		await expect(more).toBeFocused();
		if (width === 390) await expect(input).toHaveValue("测试草稿保留");
		await more.click();
		await detail.getByRole("button", { name: "关闭", exact: true }).click();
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
