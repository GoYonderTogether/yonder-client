import { devices, expect, type Page, test } from "@playwright/test";
import { quota } from "./fixtures/quota.ts";
import { expectSolidSurface } from "./fixtures/surface.ts";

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
			.filter({ has: page.getByRole("heading", { name: "事情", exact: true }) });
		await expect(header.getByRole("heading", { name: "事情", exact: true })).toBeVisible();
		const group = header.getByRole("radiogroup", { name: "事情" });
		await expect(group).toBeVisible();
		const titleBox = await header.getByRole("heading", { name: "事情", exact: true }).boundingBox();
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
		const rail = page.getByRole("navigation", { name: "主导航" });
		await expect(rail.locator("ul button")).toHaveText(["AI", "事情", "记忆", "灵感"]);
		await expect(rail.getByRole("button", { name: "AI", exact: true })).toHaveAttribute("aria-current", "page");
		await expect(page.getByRole("button", { name: "Bot 状态", exact: true })).toBeVisible();
	});
}

test.describe("phone header", () => {
	const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
	test.use(phone);
	test("shows settings on AI and centered titles on Tasks and Memory", async ({ page }, info) => {
		await isolate(page);
		await page.goto("/ai");
		await expect(page.locator('[data-layout-mode="mobile"]')).toBeVisible();
		const conversationHeader = page.locator("[data-conversation-header]");
		await expect(conversationHeader.getByRole("button", { name: "设置", exact: true })).toBeVisible();
		// The Bot identity is the chat's own header, not a top bar of the phone's.
		await expect(conversationHeader.locator("[data-chat-agent-name]")).toHaveText("Bot");
		await expect(conversationHeader.locator("[data-chat-agent-avatar]")).toHaveAttribute("title", "Bot");
		await expect(conversationHeader.locator("[data-avatar-fallback]")).toBeVisible();
		await page.screenshot({ path: info.outputPath("phone-messages-header.png") });
		await conversationHeader.getByRole("button", { name: "设置", exact: true }).click();
		const me = page.getByRole("dialog", { name: "我", exact: true });
		await expect(me.getByText("设置检查", { exact: true })).toBeVisible();
		await expect(me.getByRole("button", { name: "我的 Bot", exact: true })).toBeVisible();
		await expect(page.locator("[data-phone-sidebar]")).toHaveCount(0);
		await me.getByRole("button", { name: "关闭", exact: true }).tap();
		await expect(me).toHaveCount(0);
		for (const [path, label, screenshot] of [
			["/tasks", "事情", "phone-tasks-header.png"],
			["/memory", "记忆", "phone-memory-header.png"],
		]) {
			await page.goto(path);
			const topBar = page.locator("[data-shell-topbar]").filter({ has: page.getByRole("heading", { name: label }) });
			const heading = topBar.getByRole("heading", { name: label, exact: true });
			await expect(heading).toBeVisible();
			await expect(topBar.getByText("设置检查", { exact: true })).toHaveCount(0);
			await expect(topBar.getByRole("button")).toHaveCount(label === "事情" ? 1 : 0);
			for (const button of await topBar.getByRole("button").all()) {
				await expect(button).toHaveCSS("border-radius", "9999px");
				await expectSolidSurface(button);
				await button.tap({ trial: true });
			}
			const [bar, title] = await Promise.all([topBar.boundingBox(), heading.boundingBox()]);
			if (!bar || !title) throw new Error("Expected the phone title row");
			expect(title.x + title.width / 2).toBeCloseTo(bar.x + bar.width / 2, 0);
			await page.screenshot({ path: info.outputPath(screenshot) });
			await expect(
				page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: label, exact: true }),
			).toHaveAttribute("aria-current", "page");
		}
	});

	test("shows the add action above the mobile capsule", async ({ page }) => {
		await isolate(page);
		await page.goto("/tasks");
		await expect(page.locator('[data-layout-mode="mobile"]')).toBeVisible();
		const header = page
			.locator("[data-frame-header]")
			.filter({ has: page.getByRole("heading", { name: "事情", exact: true }) });
		await expect(header.getByRole("button", { name: "新建", exact: true })).toBeVisible();
		await expect(header.getByRole("radiogroup", { name: "事情" })).toBeVisible();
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
