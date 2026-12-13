import { devices, expect, type Page, test } from "@playwright/test";
import { quota } from "./fixtures/quota.ts";
import { expectPrivacyCover, expectSolidSurface } from "./fixtures/surface.ts";

async function isolate(page: Page) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "zh-CN"));
	const member = {
		id: "settings-person",
		kind: "person",
		handle: "settingstest",
		displayName: "设置检查",
		avatarUrl: null,
		bio: null,
		ownerId: null,
		isDefault: false,
		createdAt: "2026-11-15T00:00:00Z",
		version: 1,
	};
	const bot = {
		...member,
		id: "settings-bot",
		kind: "bot",
		handle: "settingsbot",
		displayName: "Bot",
		ownerId: "settings-person",
		isDefault: true,
	};
	// The AI home draws its Bot switcher and composer for the account's primary chat.
	const conversation = {
		id: "settings-primary",
		kind: "direct",
		isPrimary: true,
		title: null,
		members: [member, bot].map(({ id, kind, handle, displayName, avatarUrl }) => ({
			memberId: id,
			kind,
			handle,
			displayName,
			avatarUrl,
		})),
		lastMessageAt: null,
		unreadCount: 0,
		pinned: true,
		muted: false,
		version: 1,
	};
	await page.route("**/v1/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		const json =
			path === "/v1/auth/refresh"
				? { accessToken: "isolated-settings-test" }
				: path === "/v1/me"
					? { member, bot, hasPassword: true, signInMethods: [], settings: { locale: "zh-CN", theme: "light" } }
					: path === "/v1/conversations"
						? { items: [conversation] }
						: path === `/v1/conversations/${conversation.id}/messages`
							? { items: [], hasMore: false, nextCursor: null }
							: path === "/v1/providers"
								? {
										items: [],
										platformModels: [
											{ id: "mdl-glm", name: "glm-5.3-flash", enabled: true, isDefault: true },
											{ id: "mdl-deepseek", name: "DeepSeek-V4.1-Flash-1017", enabled: true, isDefault: false },
										],
									}
								: path === "/v1/quota"
									? quota
									: path === "/v1/watches"
										? { connectors: [], schedules: [], goals: [] }
										: path === "/v1/health"
											? { ok: true, version: "isolated-settings-test" }
											: { items: [], hasMore: false, nextCursor: null };
		await route.fulfill({ json });
	});
	await page.routeWebSocket("**/v1/realtime*", (socket) => socket.onMessage(() => undefined));
}

for (const width of [1280, 820, 390]) {
	test(`list headers keep titles above capsule tabs at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await isolate(page);
		await page.goto("/tasks");
		const header = page
			.locator("[data-frame-header]")
			.filter({ has: page.getByRole("heading", { name: "任务", exact: true }) });
		await expect(header.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
		const group = header.getByRole("radiogroup", { name: "任务" });
		await expect(group).toBeVisible();
		const titleBox = await header.getByRole("heading", { name: "任务", exact: true }).boundingBox();
		const tabBox = await group.boundingBox();
		if (!titleBox || !tabBox) throw new Error("List header must be visible");
		expect(tabBox.y).toBeGreaterThan(titleBox.y + titleBox.height);
		expect(tabBox.height).toBeGreaterThanOrEqual(44);
		const plus = header.getByRole("button", { name: "新建", exact: true });
		await expect(plus).toBeVisible();
		// Selection is controlled by an asynchronous router transition, not native radio state.
		await group.getByRole("radio", { name: "持续关注", exact: true }).click();
		await expect(page).toHaveURL(/\/tasks\/scheduled$/);
		await expect(group.getByRole("radio", { name: "持续关注", exact: true })).toBeChecked();
		// The plus is one button that asks the main Bot (2026-11-24), not a menu: where the page has an
		// AI composer it fills that draft, and where it has none (goals) it opens the AI home for it.
		await plus.click();
		await expect(page.getByRole("menu")).toHaveCount(0);
		await page.goto("/memory");
		await expect(page.getByRole("heading", { name: "记忆", exact: true }).first()).toBeVisible();
		await expect(page.getByRole("button", { name: "AI 对我的了解", exact: true })).toBeVisible();
		await page.goto("/ai");
		// The rail is the four tabs. The AI tab's top-left control is the Bot switcher; with no
		// conversations it says 「AI」.
		const rail = page.getByRole("navigation", { name: "主导航" });
		const tabs = rail.getByRole("button");
		await expect(tabs).toHaveCount(7); // avatar, four tabs, invite, settings
		await expect(tabs.nth(1)).toHaveAccessibleName("AI");
		await expect(tabs.nth(2)).toHaveAccessibleName("记忆");
		await expect(tabs.nth(3)).toHaveAccessibleName("灵感");
		await expect(tabs.nth(4)).toHaveAccessibleName("任务");
		await expect(tabs.nth(1)).toHaveAttribute("aria-current", "page");
		await expect(page.getByRole("button", { name: "Bot 状态", exact: true })).toBeVisible();
	});
}

test.describe("phone header", () => {
	const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
	test.use(phone);
	test("shows account identity on Messages and centered titles on Tasks and Memory", async ({ page }, info) => {
		await isolate(page);
		// A phone tab root has no top bar of its own: the conversation header carries the menu button
		// and the Bot avatar, and the account lives at the foot of the menu.
		await page.goto("/ai");
		await expect(page.locator('[data-layout-mode="mobile"]')).toBeVisible();
		const conversationHeader = page.locator("[data-conversation-header]");
		await expect(conversationHeader.getByRole("button", { name: "菜单", exact: true })).toBeVisible();
		// The Bot identity is the chat's own header, not a top bar of the phone's.
		await expect(conversationHeader.locator("[data-chat-agent-name]")).toHaveText("Bot");
		await expect(conversationHeader.locator("[data-chat-agent-avatar]")).toHaveAttribute("title", "Bot");
		await expect(conversationHeader.locator("[data-avatar-fallback]")).toBeVisible();
		await page.screenshot({ path: info.outputPath("phone-messages-header.png") });
		await conversationHeader.getByRole("button", { name: "菜单", exact: true }).click();
		const sidebar = page.locator("[data-phone-sidebar]");
		await expect(sidebar.getByText("设置检查", { exact: true })).toBeVisible();
		await expect(sidebar.locator("[data-avatar-fallback]").last()).toBeVisible();
		await expect(sidebar.locator("[data-bot-label]")).toHaveText("主 Bot");
		await expect(sidebar.locator("[data-bot-label] svg")).toHaveAttribute("fill", "currentColor");
		const cover = sidebar.locator(":scope > .material-thick");
		await expectPrivacyCover(cover);
		await expect(sidebar.locator("[data-overlay-backdrop]")).toHaveCount(0);
		const menuPanel = sidebar.getByRole("dialog", { name: "菜单" });
		await expect(menuPanel.getByRole("heading", { name: "我的 Bot" })).toBeVisible();
		expect(await cover.boundingBox()).toEqual({ x: 0, y: 0, ...phone.viewport });
		expect(await menuPanel.boundingBox()).toEqual(await cover.boundingBox());
		const close = menuPanel.getByRole("button", { name: "关闭", exact: true });
		await expect(close).toHaveCSS("border-radius", "9999px");
		await close.tap();
		await expect(sidebar).toHaveCount(0);
		await conversationHeader.getByRole("button", { name: "菜单", exact: true }).tap();
		await expect(menuPanel.getByRole("button", { name: /关注/ })).toHaveCount(0);
		const tasks = await menuPanel.getByRole("button", { name: "全部任务" }).boundingBox();
		if (!tasks) throw new Error("Expected the task row");
		const y = tasks.y + tasks.height / 2;
		await page.mouse.move(tasks.x + tasks.width * 0.65, y);
		await page.mouse.down();
		await page.mouse.move(tasks.x, y, { steps: 10 });
		await page.mouse.up();
		await expect(sidebar).toHaveCount(0);
		await expect(page).toHaveURL(/\/ai$/);
		await conversationHeader.getByRole("button", { name: "菜单", exact: true }).tap();
		await expect(menuPanel).toBeVisible();
		await page.emulateMedia({ contrast: "more", reducedMotion: "reduce" });
		await expectSolidSurface(cover);
		await page.emulateMedia({ contrast: "no-preference", reducedMotion: "reduce" });
		await page.keyboard.press("Escape");
		await expect(sidebar).toHaveCount(0);

		for (const [path, label, screenshot] of [
			["/tasks", "任务", "phone-tasks-header.png"],
			["/memory", "记忆", "phone-memory-header.png"],
		]) {
			await page.goto(path);
			const topBar = page.locator("[data-shell-topbar]").filter({ has: page.getByRole("heading", { name: label }) });
			const heading = topBar.getByRole("heading", { name: label, exact: true });
			await expect(heading).toBeVisible();
			await expect(topBar.getByText("设置检查", { exact: true })).toHaveCount(0);
			await expect(topBar.getByRole("button")).toHaveCount(label === "任务" ? 2 : 1);
			for (const button of await topBar.getByRole("button").all()) {
				await expect(button).toHaveCSS("border-radius", "9999px");
				await expectSolidSurface(button);
				await button.tap({ trial: true });
			}
			const [bar, title] = await Promise.all([topBar.boundingBox(), heading.boundingBox()]);
			if (!bar || !title) throw new Error("Expected the phone title row");
			expect(title.x + title.width / 2).toBeCloseTo(bar.x + bar.width / 2, 0);
			await page.screenshot({ path: info.outputPath(screenshot) });
			// Memory, not Tasks: a phone reaches the task list from the sidebar and comes back from it.
			if (label === "任务") continue;
			await topBar.getByRole("button", { name: "菜单", exact: true }).click();
			const menu = page.locator("[data-phone-sidebar]");
			await expect(menu.getByText("设置检查", { exact: true })).toBeVisible();
			await menu.getByText("设置检查", { exact: true }).click();
			await expect(page.getByRole("dialog", { name: "我", exact: true })).toBeVisible();
		}
	});

	test("shows the add action above the mobile capsule", async ({ page }) => {
		await isolate(page);
		await page.goto("/tasks");
		await expect(page.locator('[data-layout-mode="mobile"]')).toBeVisible();
		const header = page
			.locator("[data-frame-header]")
			.filter({ has: page.getByRole("heading", { name: "任务", exact: true }) });
		await expect(header.getByRole("button", { name: "新建", exact: true })).toBeVisible();
		await expect(header.getByRole("radiogroup", { name: "任务" })).toBeVisible();
		await header.getByRole("radio", { name: "持续关注", exact: true }).click();
		await expect(page).toHaveURL(/\/tasks\/scheduled$/);
		await expect(header.getByRole("radio", { name: "持续关注", exact: true })).toBeChecked();
		await header.getByRole("button", { name: "新建", exact: true }).click();
		await expect(page.getByRole("menu")).toHaveCount(0);
		// The phone previews the sentence in the main Bot's tall sheet; nothing is sent.
		const drawer = page.getByRole("dialog", { name: "Bot", exact: true });
		await expect(drawer).toBeVisible();
		await expect(drawer.getByRole("textbox", { name: "和 Bot 说…" })).toHaveValue("帮我安排一个定时任务：");
	});
});
