import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { bot, closeMyBots, conversation, isolateChat, openBotStatus } from "./chat-fixture.ts";
import { expectSolidSurface } from "./fixtures/surface.ts";

test.use({ reducedMotion: "reduce" });

const neutralText = (dark: boolean) => (dark ? "rgb(249, 249, 249)" : "rgb(28, 31, 35)");
const neutralSelection = (dark: boolean) => (dark ? "rgba(255, 255, 255, 0.2)" : "rgba(46, 50, 56, 0.13)");

async function capture(page: Page, info: TestInfo, name: string) {
	const directory = process.env.YONDER_STYLE_CAPTURE_DIR ?? info.outputPath("styles");
	await mkdir(directory, { recursive: true });
	await page.mouse.move(0, 0);
	await page.screenshot({ path: join(directory, `${name}.png`), animations: "disabled" });
}

async function selectStyle(page: Page, style: "classic" | "glow") {
	await page.goto("/me/general");
	await expect(page.locator("html")).toHaveAttribute("data-style", "classic");
	// Old installations retain their saved style after the picker was retired.
	await expect(page.getByRole("radio", { name: "渐变晕染", exact: true })).toHaveCount(0);
	await page.evaluate((value) => localStorage.setItem("yonder.style", value), style);
	const dark = (await page.locator("html").getAttribute("data-theme")) === "dark";
	const choice = page.getByRole("radio", { name: dark ? "深色" : "浅色", exact: true });
	await choice.focus();
	await page.keyboard.press("Space");
	await expect(choice).toBeChecked();
	await page.reload();
	await expect(choice).toBeChecked();
	await expect(page.locator("html")).toHaveAttribute("data-style", style);
}

async function assertNavigationSelection(page: Page, dark: boolean) {
	const selected = page.getByRole("navigation", { name: "主导航" }).locator('[aria-current="page"]');
	await expect(selected).toHaveCSS("color", neutralText(dark));
	// The desktop rail uses a solid foreground glyph. The phone shows the Bot avatar.
	if ((await page.locator("[data-layout-mode]").getAttribute("data-layout-mode")) === "wide") {
		const glyph = selected.locator('svg[data-tab-icon="ai"]');
		await expect(glyph).toHaveCSS("color", neutralText(dark));
		await expect(glyph).toHaveCSS("fill", neutralText(dark));
		await expect(glyph).toHaveCSS("stroke", "none");
	}
}

async function assertChatSurfaces(page: Page, dark: boolean, style: "classic" | "glow") {
	await page.goto(`/messages/${conversation.id}`);
	await expect(page.getByRole("log")).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-theme", dark ? "dark" : "light");
	const surfaces = await page.locator("[data-layout-mode]").evaluate((shell) => {
		const main = shell.querySelector("main");
		const chrome = shell.querySelector(".yonder-chrome");
		if (!main || !chrome) throw new Error("Expected the actual app shell");
		return {
			main: getComputedStyle(main).backgroundColor,
			mainImage: getComputedStyle(main).backgroundImage,
			chromeImage: getComputedStyle(chrome).backgroundImage,
			style: localStorage.getItem("yonder.style"),
			overflow: document.documentElement.scrollWidth > innerWidth,
		};
	});
	expect(surfaces.main).toBe(dark ? "rgb(22, 22, 26)" : "rgb(255, 255, 255)");
	expect(surfaces.mainImage).toBe("none");
	expect(surfaces.style).toBe(style);
	expect(surfaces.overflow).toBe(false);
	expect(surfaces.chromeImage).toBe("none");
	const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
	await input.focus();
	await expect(input).toBeFocused();
	await expect(input).toHaveCSS("outline-style", "none");
	await expect(page.locator(".composer-box")).toHaveCSS("outline-style", "none");
	await expectSolidSurface(page.locator(".composer-box"));
	await input.blur();
	if ((await page.locator("[data-layout-mode]").getAttribute("data-layout-mode")) === "wide") {
		const railTab = page.getByRole("navigation", { name: "主导航" }).locator('[aria-current="page"]');
		await assertNavigationSelection(page, dark);
		// The rail's selected tab is a Semi neutral fill (`--color-bg-selected`), not a transparent cell.
		await expect(railTab).toHaveCSS("background-color", neutralSelection(dark));
		await expect(railTab).toHaveCSS("color", neutralText(dark));
		// The My Bots list names the open Bot as its current row; it carries the same neutral fill.
		await page.getByRole("button", { name: "设置", exact: true }).click();
		await page.getByRole("button", { name: "我的 AI 助理", exact: true }).click();
		const selectedRow = page.locator("[data-settings-detail=bots] li:has(> button[aria-current=true])");
		const selected = selectedRow.locator("> button[aria-current=true]");
		await expectSolidSurface(page.locator("[data-settings-detail=bots] ul").last());
		await expect(selected).toHaveCount(1);
		await expect(selected).toHaveCSS("background-color", neutralSelection(dark));
		await expect(selected).toHaveCSS("color", neutralText(dark));
		const selection = await selected.evaluate((element) => getComputedStyle(element, "::selection").backgroundColor);
		expect(selection).toBe(neutralSelection(dark));
		await closeMyBots(page);
	}
}

for (const dark of [false, true]) {
	for (const style of ["classic", "glow"] as const) {
		test(`desktop ${style} ${dark ? "dark" : "light"} uses Semi surfaces and retains the stored style with the picker retired`, async ({
			page,
			browser,
		}, info) => {
			await page.setViewportSize({ width: 1440, height: 960 });
			await isolateChat(page, { dark });
			const second = { ...bot, id: "second", isDefault: false, displayName: "Second" };
			await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [second] } }));
			await page.route("**/v1/conversations", (route) =>
				route.fulfill({
					json: {
						items: [
							conversation,
							{
								...conversation,
								isPrimary: false,
								id: "second-chat",
								members: conversation.members.map((m) =>
									m.memberId === bot.id ? { ...m, memberId: second.id, displayName: second.displayName } : m,
								),
							},
						],
					},
				}),
			);
			await selectStyle(page, style);
			await capture(page, info, `desktop-settings-${style}-${dark ? "dark" : "light"}`);
			await assertChatSurfaces(page, dark, style);
			await capture(page, info, `desktop-chat-${style}-${dark ? "dark" : "light"}`);
			// Bot status still uses the shared segmented control. Follow is now a single view.
			await openBotStatus(page);
			const segment = page
				.getByRole("radiogroup", { name: "助理状态" })
				.getByRole("radio", { checked: true })
				.locator("+ span");
			await expect(segment).toHaveCSS("background-color", dark ? "rgb(86, 88, 97)" : "rgb(255, 255, 255)");
			await expect(segment).toHaveCSS("color", neutralText(dark));
			await page.keyboard.press("Escape");
			const follow = page
				.getByRole("navigation", { name: "主导航" })
				.getByRole("button", { name: "跟进", exact: true });
			await follow.click();
			await expect(follow).toHaveAttribute("aria-current", "page");
			await expect(follow).toHaveCSS("background-color", neutralSelection(dark));
			await expect(follow).toHaveCSS("color", neutralText(dark));
			await expect(page.getByRole("radiogroup", { name: "跟进", exact: true })).toBeVisible();
			await expect(page.getByRole("radiogroup")).toHaveCount(0);
			// The guest split download menu uses menu items, not sticky pressed platform buttons.
			const guest = await browser.newContext({ serviceWorkers: "block", reducedMotion: "reduce" });
			try {
				await guest.addInitScript(
					({ dark, style }) => {
						localStorage.setItem("yonder.locale", "zh-CN");
						localStorage.setItem("yonder.theme", dark ? "dark" : "light");
						localStorage.setItem("yonder.style", style);
					},
					{ dark, style },
				);
				const guestPage = await guest.newPage();
				await guestPage.goto("/");
				await expect(guestPage.locator(".lp-hero .lp-download-main")).toBeVisible();
				const options = guestPage.getByRole("button", { name: "下载选项", exact: true });
				await options.press("Enter");
				const menu = guestPage.getByRole("menu", { name: "下载选项", exact: true });
				await expect(menu.getByRole("menuitem", { name: /Windows/ })).toBeVisible();
				// Keep sign-in on the guest profile. The signed-in page can restore a cached session.
				await guestPage.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
				await guestPage.goto("/sign-in");
				for (const name of ["用户协议", "隐私政策"]) {
					await expect(guestPage.getByRole("link", { name, exact: true })).toHaveCSS(
						"text-decoration-line",
						"underline",
					);
				}
				await guestPage.locator('[aria-haspopup="listbox"]').first().click();
				const option = guestPage.getByRole("option", { selected: true });
				await expect(option).toHaveCSS("background-color", neutralSelection(dark));
				await expect(option).toHaveCSS("color", neutralText(dark));
			} finally {
				await guest.close();
			}
		});
	}
}

test.describe("phone styles", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
		isMobile: true,
		hasTouch: true,
	});
	for (const dark of [false, true]) {
		for (const style of ["classic", "glow"] as const) {
			test(`${style} ${dark ? "dark" : "light"} uses the current flat chrome even with old preferences`, async ({
				page,
			}, info) => {
				await isolateChat(page, { dark });
				await selectStyle(page, style);
				await assertChatSurfaces(page, dark, style);
				await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
				await expect(page.locator("[data-mobile-dock]")).toHaveCount(1);
				await capture(page, info, `phone-chat-${style}-${dark ? "dark" : "light"}`);
				await page.goto("/messages");
				await expect(page).toHaveURL(/\/people$/);
				await expect(
					page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "联系人", exact: true }),
				).toHaveAttribute("aria-current", "page");
				await assertNavigationSelection(page, dark);
				await capture(page, info, `phone-list-${style}-${dark ? "dark" : "light"}`);
			});
		}
	}
});
