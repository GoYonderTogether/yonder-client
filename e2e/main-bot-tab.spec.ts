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
	// Both AI and tasks are tab roots.
	await expect(page.getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
	await nav.getByRole("button", { name: "事情", exact: true }).click();
	await expect(page).toHaveURL(/\/tasks$/);
	await expect(page.getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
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
			conversation.members[0],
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
	await page.getByRole("button", { name: "设置", exact: true }).click();
	await page.getByRole("button", { name: "我的 Bot", exact: true }).click();
	await page.locator(`[data-open-chat="${bot.id}"]`).click();
	await expect(page).toHaveURL(/\/ai$/);
	await expect(mainBot.getByRole("img", { name: "5 条未读消息" })).toHaveCount(2);
});

test("primary chat opens search directly without IM actions", async ({ page }) => {
	await isolateChat(page);
	await page.goto("/ai");
	await page.getByRole("button", { name: "查找聊天记录", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "查找聊天记录", exact: true });
	await expect(dialog.getByRole("searchbox")).toBeFocused();
	await expect(dialog.getByRole("switch")).toHaveCount(0);
});

test("iPhone secondary Bot conversation notifications only show the mute switch", async ({ page }) => {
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
	const other = { ...bot, id: "second", isDefault: false };
	const chat = {
		...conversation,
		id: "second-chat",
		isPrimary: false,
		members: [conversation.members[0], { ...other, memberId: other.id }],
	};
	let muted = false;
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [other] } }));
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [conversation, { ...chat, muted }] } }),
	);
	await page.route(`**/v1/conversations/${chat.id}/preferences`, (route) => {
		muted = route.request().postDataJSON().muted;
		return route.fulfill({ json: { ok: true } });
	});
	await page.goto(`/ai/${chat.id}`);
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

	for (const title of ["事情", "记忆", "灵感"]) {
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

test("only a second AI tap opens the Bot choices, and back, outside and a repeat dismiss them", async ({ page }) => {
	await isolateChat(page);
	await page.goto("/tasks");
	const ai = page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "AI", exact: true });
	const choices = page.locator("[data-bot-dock-list]");
	await ai.tap();
	await expect(ai).toHaveAttribute("aria-current", "page");
	await expect(choices).toHaveCount(0);
	await ai.tap();
	await expect(choices).toBeVisible();
	await expect(choices.getByRole("button")).toHaveCount(2);
	await ai.tap();
	await expect(choices).toHaveCount(0);
	await ai.tap();
	await expect(choices).toBeVisible();
	await page.touchscreen.tap(270, 180);
	await expect(choices).toHaveCount(0);
	await ai.tap();
	await expect(choices).toBeVisible();
	await page.goBack();
	await expect(choices).toHaveCount(0);
	await expect(page).toHaveURL(/\/ai$/);
});
test("AI tab scrolls through existing Bots and opens a selected conversation without losing a draft", async ({
	page,
}) => {
	await isolateChat(page);
	const others = Array.from({ length: 10 }, (_, index) => ({
		...bot,
		id: `other-${index}`,
		displayName: `我的助手${index}`,
		isDefault: false,
	}));
	const chats = others.map((other) => ({
		...conversation,
		id: `chat-${other.id}`,
		isPrimary: false,
		unreadCount: 2,
		members: [person, other].map((member) => ({ ...member, memberId: member.id })),
	}));
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [bot, ...others] } }));
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, ...chats] } }));
	await page.goto("/ai");
	const editor = page.getByRole("textbox", { name: /^和 / });
	await editor.fill("周一的计划");
	await editor.blur();
	const ai = page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "AI", exact: true });
	const list = page.locator("[data-bot-dock-list]");
	await ai.tap();
	const last = list.getByRole("button", { name: /我的助手9/ });
	await expect(last).not.toBeInViewport();
	const box = await list.boundingBox();
	if (!box) throw Error("No Bot choices");
	await page.mouse.move(box.x + 40, box.y + box.height - 30);
	await page.mouse.down();
	await page.mouse.move(box.x + 40, box.y + 10, { steps: 10 });
	await page.mouse.up();
	await expect(last).toBeInViewport();
	await expect(last.getByRole("img", { name: /2 条未读/ })).toBeVisible();
	await last.tap();
	await expect(page).toHaveURL(/\/ai\/chat-other-9$/);
	await expect(list).toHaveCount(0);
	await ai.tap();
	await expect(last).toHaveAttribute("aria-current", "true");
	await expect(last).toBeInViewport();
	await list.getByRole("button", { name: /界面验收 BOT/ }).tap();
	await expect(page).toHaveURL(/\/ai$/);
	await expect(editor).toHaveValue("周一的计划");
});
test("native AI tab dispatch reopens and dismisses the picker", async ({ page }) => {
	await isolateChat(page);
	await page.addInitScript(() =>
		Object.assign(window, { __YONDER_NATIVE_GLASS_MODE__: "regular", __YONDER_SYNC_NATIVE_TAB_BAR__: () => {} }),
	);
	await page.goto("/ai");
	await expect(page.locator("[data-native-tab-spacer]")).toBeVisible();
	const tap = () =>
		page.evaluate(() => {
			window.dispatchEvent(new CustomEvent("yonder-native-tab", { detail: { id: "ai" } }));
		});
	await tap();
	await expect(page.locator("[data-bot-dock-list]")).toBeVisible();
	await tap();
	await expect(page.locator("[data-bot-dock-list]")).toHaveCount(0);
});
