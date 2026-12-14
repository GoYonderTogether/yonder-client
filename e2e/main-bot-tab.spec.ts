import { expect, test } from "@playwright/test";
import { bodies, bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";

test.use({
	viewport: { width: 320, height: 700 },
	isMobile: true,
	hasTouch: true,
	userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
});

test("the first phone tab opens the existing primary chat and keeps only its own label", async ({ page }, testInfo) => {
	await isolateChat(page);
	let unreadCount = 1;
	const muted = {
		...conversation,
		id: "muted-chat",
		title: "免打扰会话",
		kind: "group",
		isPrimary: false,
		muted: true,
		pinned: false,
		unreadCount: 3,
	};
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [{ ...conversation, unreadCount }, muted] } }),
	);
	await page.route(`**/v1/conversations/${conversation.id}/read`, (route) => {
		unreadCount = 0;
		return route.fulfill({ json: { ok: true } });
	});
	await page.route("**/v1/me", (route) =>
		route.fulfill({
			json: {
				member: person,
				bot: { ...bot, displayName: "甲乙丙丁戊🧑🏼‍🚀庚辛壬癸" },
				settings: { locale: "zh-CN", theme: "light" },
			},
		}),
	);
	await page.goto("/ai");
	const nav = page.getByRole("navigation", { name: "主导航" });
	// The first cell is the AI tab: its own label plus the Bot's avatar, never the (long) Bot name.
	const mainBot = nav.getByRole("button", { name: "AI", exact: true });
	await expect(mainBot).toBeVisible();
	await expect(mainBot).toHaveText("AI");
	await expect(mainBot.locator(".bot-tab-avatar")).toBeVisible();
	// The chat is already the AI tab's own page; the header keeps the Bot's own name.
	await expect(page.getByRole("log")).toBeVisible();
	await expect(page.locator("[data-floating-frame-header] [data-chat-agent-avatar]")).toHaveAttribute(
		"title",
		bot.displayName,
	);
	// The AI page is its own tab root, so the open chat is already read and carries no mark.
	await expect(mainBot).toHaveAttribute("aria-current", "page");
	await expect(mainBot.getByRole("img", { name: /未读消息/ })).toHaveCount(0);
	await mainBot.click();
	await expect(page).toHaveURL(/\/ai$/);
	await expect(page.getByRole("log")).toBeVisible();
	// A tab root has no way back; Tasks is reached from the sidebar, not the tab bar.
	await expect(page.getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
	await expect(nav.getByRole("button", { name: "任务", exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "菜单", exact: true }).click();
	const sidebar = page.getByRole("dialog", { name: "菜单" });
	await expect(sidebar).toBeVisible();
	await sidebar.getByRole("button", { name: "全部任务" }).click();
	await expect(page).toHaveURL(/\/tasks$/);
	await expect(page.getByRole("button", { name: "返回", exact: true })).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("phone-unread-dots.png") });
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("a retired portrait remains a static photo in the header and AI tab during typing", async ({ page }) => {
	const cat = {
		...bot,
		id: "cat",
		displayName: "小橘",
		isDefault: false,
		avatarUrl: "/files/avatars/account/8e3d23ec70c004de.png?v=8e3d23ec70c0",
	};
	const chat = {
		...conversation,
		id: "cat-chat",
		isPrimary: false,
		members: [conversation.members[0], { ...cat, memberId: cat.id }],
	};
	const reply = { ...message("reply-02", "我在整理。", false, true), conversationId: chat.id, senderId: cat.id };
	await isolateChat(page, { items: [reply] });
	await page.route(`**${cat.avatarUrl}`, (route) =>
		route.fulfill({ path: "brand/assets/png/yonder-tile-ink-1024.png" }),
	);
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [cat] } }));
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, chat] } }));
	await page.goto(`/ai/${chat.id}`);
	const header = page.locator("[data-chat-agent-avatar]");
	await expect(header.locator("img")).toHaveAttribute("src", cat.avatarUrl);
	await expect(header.locator("img")).toHaveCSS("opacity", "1");
	await expect(header.locator("[data-bot-action]")).toHaveCount(0);
	const tab = page.getByRole("navigation", { name: "主导航" });
	const photos = tab.locator("[data-bot-tab-state=working] img");
	await expect(photos).toHaveCount(2);
	await expect(photos.first()).toHaveAttribute("src", cat.avatarUrl);
	await expect(tab.locator("[data-bot-action]")).toHaveCount(0);
});

test("the phone AI badge counts the owner's other Bots separately from the open chat", async ({ page }) => {
	await isolateChat(page);
	const other = {
		...conversation,
		id: "willow-chat",
		isPrimary: false,
		pinned: false,
		title: null,
		members: [
			...conversation.members,
			{ memberId: "willow", kind: "bot", handle: "willow", displayName: "Willow", avatarUrl: null, avatarColor: "3" },
		],
	};
	await page.route("**/v1/contacts", (route) =>
		route.fulfill({
			json: {
				items: [{ ...bot, id: "willow", displayName: "Willow", isDefault: false }],
			},
		}),
	);
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({
			json: {
				items: [
					{ ...conversation, unreadCount: 1 },
					{ ...other, unreadCount: 5 },
				],
			},
		}),
	);
	await page.goto("/ai");
	await expect(page.getByRole("log")).toBeVisible();
	const nav = page.getByRole("navigation", { name: "主导航" });
	const mainBot = nav.getByRole("button", { name: "AI", exact: true });
	// The reading chat is excluded from its own tab's count; only the other Bot's five remain.
	await expect(mainBot).toHaveAttribute("aria-current", "page");
	// The bar renders each cell twice (muted base, coloured lens); both carry the same mark.
	await expect(mainBot.getByRole("img", { name: "5 条未读消息" })).toHaveCount(2);
	await expect(mainBot.getByRole("img", { name: "5 条未读消息" }).first()).toHaveText("5");
	// The sidebar names the reading Bot; tasks have no tab of their own on a phone.
	await page.getByRole("button", { name: "菜单", exact: true }).click();
	const sidebar = page.getByRole("dialog", { name: "菜单" });
	await expect(sidebar.locator("section").first()).toContainText("界面验收 BOT");
	await expect(sidebar.getByRole("button", { name: "全部任务" })).toBeVisible();
	// Opening that Bot reads it; coming back to AI drops it from the tab badge.
	await sidebar.locator("section").first().getByRole("button").first().click();
	await expect(page).toHaveURL(/\/ai$/);
	await expect(mainBot.getByRole("img", { name: "5 条未读消息" })).toHaveCount(2);
});

test("iPhone conversation notifications only show the mute switch", async ({ page }) => {
	await isolateChat(page);
	await page.addInitScript(() => {
		localStorage.setItem("dev.yonder.desktop.refresh-token", "isolated-notification-settings");
		Object.defineProperty(window, "__TAURI_INTERNALS__", {
			value: {
				invoke: async (command: string) => {
					if (command === "plugin:yonder-notifications|permission_status") return "denied";
					return null;
				},
				transformCallback: () => 1,
				unregisterCallback: () => undefined,
				metadata: { currentWindow: { label: "main" } },
			},
		});
	});
	let muted = false;
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [{ ...conversation, muted }] } }));
	await page.route(`**/v1/conversations/${conversation.id}/preferences`, (route) => {
		muted = route.request().postDataJSON().muted;
		return route.fulfill({ json: { ok: true } });
	});
	await page.goto("/messages/main");
	// Notification settings belong to this conversation.
	await page.getByRole("button", { name: "对话操作", exact: true }).click();
	const toggle = page.getByRole("switch", { name: "消息免打扰" });
	await expect(toggle).toBeVisible();
	const card = page.getByRole("dialog", { name: "对话操作", exact: true });
	await expect(card.locator("li")).toHaveCount(1);
	await expect(card.getByText(/允许系统通知|打开通知设置|设备或浏览器/u)).toHaveCount(0);
	const saved = page.waitForRequest(
		(request) => request.method() === "PATCH" && request.url().endsWith("/preferences"),
	);
	await toggle.click();
	expect((await saved).postDataJSON()).toEqual({ muted: true });
	await expect(toggle).toBeChecked();
});

test("an existing primary conversation deep link lands on the AI tab, not a second copy of it", async ({ page }) => {
	await isolateChat(page);
	await page.route("**/v1/me", (route) =>
		route.fulfill({
			json: {
				member: person,
				bot: { ...bot, nicknames: ["栗子"], selectedNickname: "栗子" },
				settings: { locale: "zh-CN", theme: "light" },
			},
		}),
	);
	await page.goto(`/ai/${conversation.id}`);
	await expect(page.getByText(bodies.question, { exact: true })).toBeVisible();
	const nav = page.getByRole("navigation", { name: "主导航" });
	const firstTab = nav.getByRole("button").first();
	// The AI tab keeps one fixed, short label; the main Bot's chat is that tab's own page.
	await expect(firstTab).toHaveAccessibleName("AI");
	await expect(firstTab).toHaveAttribute("aria-current", "page");
	await expect(page).toHaveURL(/\/ai\/chat-route-check$/);
	// The header identifies the main Bot through its avatar tooltip.
	await expect(page.locator("[data-floating-frame-header] [data-chat-agent-avatar]")).toHaveAttribute(
		"title",
		bot.displayName,
	);
	await expect(page.getByRole("textbox", { name: /和 界面验收 BOT 说/ })).toBeVisible();
});

test("leaving the main Bot tab removes its root without a detail exit animation", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await isolateChat(page);
	await page.goto("/ai");
	const nav = page.getByRole("navigation", { name: "主导航" });
	const mainBot = nav.getByRole("button", { name: "AI", exact: true });
	const root = page.locator('[data-page-layer="detail"]').filter({ has: page.locator("[data-chat-agent-title]") });

	for (const title of ["记忆", "灵感"]) {
		await expect(root).toBeVisible();
		const previousRoot = await root.elementHandle();
		const tab = nav.getByRole("button", { name: title, exact: true });
		await tab.click();
		// Observe the tab commit, then check the old layer immediately rather than waiting out an exit.
		await expect(tab).toHaveAttribute("aria-current", "page");
		expect(await previousRoot.evaluate((element) => element.isConnected)).toBe(false);
		await mainBot.click();
		await expect(mainBot).toHaveAttribute("aria-current", "page");
		await expect(page.getByText(bodies.question, { exact: true })).toBeVisible();
	}
});
