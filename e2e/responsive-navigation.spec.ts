import { writeFile } from "node:fs/promises";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";
import { quota } from "./fixtures/quota.ts";

// These fixtures stay in the isolated browser; no real account, message, or native command is used.
const member = {
	id: "person-ui",
	kind: "person",
	handle: "uitest",
	displayName: "UI Test",
	avatarUrl: null,
	bio: null,
	createdAt: "2026-11-15T00:00:00Z",
	version: 1,
};
const bot = { ...member, id: "bot-ui", kind: "bot", handle: "uibot", displayName: "Test Bot" };
const conversation = {
	id: "conversation-ui",
	kind: "direct",
	isPrimary: true,
	title: null,
	members: [member, bot].map(({ id, ...rest }) => ({ ...rest, memberId: id })),
	lastMessageAt: null,
	unreadCount: 0,
	pinned: true,
	version: 1,
};

async function isolate(page: Page) {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await page.route("**/v1/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/v1/memory/files/content")
			return route.fulfill({ json: { path: new URL(route.request().url()).searchParams.get("path"), content: "" } });
		if (path === "/v1/providers") return route.fulfill({ json: { items: [], platformModels: [] } });
		const json =
			path === "/v1/auth/refresh"
				? { accessToken: "public-ui-test", refreshToken: "public-ui-test" }
				: path === "/v1/me"
					? { member, bot, hasPassword: true, signInMethods: [], settings: { locale: "en", theme: "light" } }
					: path === "/v1/conversations"
						? { items: [conversation] }
						: path.endsWith("/messages")
							? { items: [], nextCursor: null, hasMore: false }
							: path === "/v1/health"
								? { ok: true, version: "public-ui-test" }
								: path === "/v1/quota"
									? quota
									: { items: [] };
		await route.fulfill({ json });
	});
	await page.routeWebSocket("**/v1/realtime*", (socket) => socket.onMessage(() => undefined));
}

function panel(page: Page, side: "left" | "right") {
	return page.locator(`[data-page-side="${side}"]`).last();
}

async function translation(layer: Locator) {
	return layer.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41);
}

async function settled(layer: Locator) {
	await expect(layer).toBeVisible();
	await expect.poll(() => translation(layer)).toBeCloseTo(0, 0);
}

type MotionCapture = Window & {
	navigationCapture?: { frame: number; values: number[]; childValues: number[]; childWorld: number[] };
};

async function captureHorizontalOffsets(page: Page, selector: string) {
	await page.evaluate((selector) => {
		const capture: NonNullable<MotionCapture["navigationCapture"]> = {
			frame: 0,
			values: [],
			childValues: [],
			childWorld: [],
		};
		(window as MotionCapture).navigationCapture = capture;
		const tick = () => {
			const surfaces = document.querySelectorAll(selector);
			if (surfaces.length)
				capture.values.push(
					Math.max(...Array.from(surfaces, (surface) => Math.abs(surface.getBoundingClientRect().x))),
				);
			capture.frame = requestAnimationFrame(tick);
		};
		capture.frame = requestAnimationFrame(tick);
	}, selector);
}

async function expectStationarySurface(page: Page) {
	const frameCount = await page.evaluate(() => ((window as MotionCapture).navigationCapture?.values.length ?? 0) + 8);
	await page.waitForFunction(
		(count) => ((window as MotionCapture).navigationCapture?.values.length ?? 0) >= count,
		frameCount,
	);
	const { values } = await stopCapture(page);
	// The LiquidLensBar is inset by the dock's padding (13.19px at 390), so its left edge is not 0; what
	// matters is that it never travels across the switch. A jump would move it by a tab's width.
	const travel = Math.max(...values) - Math.min(...values);
	expect(travel).toBeLessThan(1);
}

async function startCapture(page: Page, key: string, childKey?: string) {
	await page.evaluate(
		({ layerKey, childKey }) => {
			const capture = { frame: 0, values: [] as number[], childValues: [] as number[], childWorld: [] as number[] };
			(window as MotionCapture).navigationCapture = capture;
			const tick = () => {
				const element = document.querySelector(`[data-page-layer="${layerKey}"]`);
				if (element && getComputedStyle(element).visibility !== "hidden") {
					capture.values.push(new DOMMatrixReadOnly(getComputedStyle(element).transform).m41);
				}
				const child = childKey ? document.querySelector(`[data-page-layer="${childKey}"]`) : null;
				if (child) {
					capture.childValues.push(new DOMMatrixReadOnly(getComputedStyle(child).transform).m41);
					capture.childWorld.push(child.getBoundingClientRect().x);
				}
				capture.frame = requestAnimationFrame(tick);
			};
			capture.frame = requestAnimationFrame(tick);
		},
		{ layerKey: key, childKey },
	);
}

async function stopCapture(page: Page) {
	return page.evaluate(() => {
		const capture = (window as MotionCapture).navigationCapture;
		if (!capture) throw new Error("Expected an active motion capture");
		cancelAnimationFrame(capture.frame);
		return { values: capture.values, childValues: capture.childValues, childWorld: capture.childWorld };
	});
}

async function drag(page: Page, layer: Locator, distance: number, release = true) {
	const bounds = await layer.boundingBox();
	if (!bounds) throw new Error("Expected a visible navigation layer");
	const startX = distance > 0 ? bounds.x + 12 : bounds.x + bounds.width - 12;
	const y = bounds.y + Math.min(150, bounds.height / 3);
	await page.mouse.move(startX, y);
	await page.mouse.down();
	await page.mouse.move(startX + distance, y, { steps: 12 });
	if (release) await page.mouse.up();
}

async function openMe(page: Page) {
	await page.getByRole("button", { name: "Settings", exact: true }).click();
}

/**
 * Layout rules the frame has to keep at every width. The tabs are Chat, Records and Following
 * (`nav.tabs`; a91a09a5c retired 「人」 and the message list), and `/messages` redirects to `/ai`.
 * The phone dock is LiquidLensBar: `nav[aria-label] > ul[data-liquid-track] > button[aria-label]`.
 */
test.beforeEach(async ({ page }) => isolate(page));

test("wide Me restores the section and returns to the chat draft", async ({ page }, testInfo) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await isolate(page);
	await page.setViewportSize({ width: 1280, height: 850 });
	await page.goto("/ai");
	await page.getByRole("textbox", { name: "Message Test Bot" }).fill("Keep this draft");
	await openMe(page);
	await expect(page).toHaveURL(/\/me\/profile$/);
	await expect(page.getByRole("heading", { name: "Edit profile", exact: true })).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("desktop-me-profile.png") });
	await page.getByRole("button", { name: "Account and security", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/account$/);
	await page.getByRole("button", { name: /^Change password/ }).click();
	await expect(page).toHaveURL(/\/me\/account\/password$/);
	// The previous account layer stays mounted and becomes inert after the URL changes.
	const passwordPage = page.locator('[data-page-layer="/me/account/password"]');
	await passwordPage.getByRole("button", { name: "Close", exact: true }).click();
	await expect(page).toHaveURL(/\/ai$/);
	await expect(page.getByRole("textbox", { name: "Message Test Bot" })).toHaveValue("Keep this draft");
	await openMe(page);
	await expect(page).toHaveURL(/\/me\/account$/);
	await expect(page.getByRole("heading", { name: "Account and security", exact: true })).toBeVisible();
	await page.goto("/me");
	await expect(page).toHaveURL(/\/me\/account$/);
	await page.reload();
	await expect(page).toHaveURL(/\/me\/account$/);
	await page.getByRole("button", { name: "General", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/general$/);
	await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
	await expect(page.getByRole("combobox", { name: "语言", exact: true })).toHaveValue("zh-CN");
	await page.getByRole("button", { name: "编辑资料", exact: true }).click();
	await expect(page.getByRole("heading", { name: "编辑资料", exact: true })).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("desktop-me-profile-zh.png") });
});

test("wide Me defaults safely and does not reuse another account's section", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await isolate(page);
	await page.setViewportSize({ width: 1280, height: 850 });
	await page.addInitScript(() => {
		// Section memory is stored inside the app's own `yonder.` namespace.
		localStorage.setItem("yonder.me-section.other-account", "about");
		localStorage.setItem("yonder.me-section.person-ui", "account/password");
	});
	await page.goto("/me");
	await expect(page).toHaveURL(/\/me\/profile$/);
	await expect(page.getByRole("heading", { name: "Edit profile", exact: true })).toBeVisible();
	await page.getByRole("button", { name: "About", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/about$/);
	await expect.poll(() => page.evaluate(() => localStorage.getItem("yonder.me-section.person-ui"))).toBe("about");
	// A wide window keeps the list beside the page, so there is no Back button; Escape is the exit.
	await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(/\/ai$/);
});

test("a cached narrow desktop can open the Me list directly", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await isolate(page);
	await simulateDesktopListHost(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/ai");
	await expect(page.getByRole("region", { name: "Test Bot" })).toBeVisible();
	await page.goto("/me");
	await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "compact");
	await expect(page.getByRole("button", { name: "Account and security", exact: true })).toBeVisible();
	await expect(page).toHaveURL(/\/me$/);
});

test("a narrow desktop retains its rail, layered settings, and draft", async ({ page }, testInfo) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await isolate(page);
	await simulateDesktopListHost(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/ai");
	await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "compact");
	const navigation = page.getByRole("navigation", { name: "Main navigation" });
	for (const label of ["Chat", "Records", "Following"])
		await expect(navigation.getByRole("button", { name: label, exact: true })).toBeVisible();
	// The chat is the tab's only pane; the message list beside it is gone (a91a09a5c). The chat's own
	// pane is `[data-page-layer="detail"]`, so the absence of a list is asserted by its log instead.
	await expect(page.getByRole("region", { name: "Test Bot" })).toBeVisible();
	// The fixture conversation has no history, so the chat shows its empty state, not a log.
	await expect(page.getByText("No messages yet", { exact: true })).toBeVisible();
	// The rail is the only list-bearing surface; the old 「消息」 list column is gone.
	await expect(page.locator('[data-layout-mode] [role="list"][aria-label="Messages"]')).toHaveCount(0);
	await page.screenshot({ path: testInfo.outputPath("desktop-390-chat.png") });
	await page.getByRole("textbox", { name: "Message Test Bot" }).fill("Unsent UI check");
	await openMe(page);
	await expect(page).toHaveURL(/\/me$/);
	await settled(panel(page, "left"));
	await page.getByRole("button", { name: "Account and security", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/account$/);
	await settled(panel(page, "right"));
	await page.getByRole("button", { name: /^Change password/ }).click();
	await expect(page).toHaveURL(/\/me\/account\/password$/);
	await page.goBack();
	await expect(page).toHaveURL(/\/me\/account$/);
	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(/\/me$/);
	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(/\/ai$/);
	await expect(page.getByRole("textbox", { name: "Message Test Bot" })).toHaveValue("Unsent UI check");
});

async function changeWithoutSlide(page: Page, from: string, to: string, action: () => Promise<void>) {
	await startCapture(page, from, to);
	await action();
	await expect(page.locator(`[data-page-layer="${to}"]`)).not.toHaveAttribute("inert", "");
	await page.waitForFunction(() => ((window as MotionCapture).navigationCapture?.childValues.length ?? 0) >= 3);
	const frames = await stopCapture(page);
	expect(Math.max(...frames.values.map(Math.abs), ...frames.childValues.map(Math.abs))).toBeLessThan(1);
}
for (const width of [390, 1280]) {
	test(`desktop settings change pages without sliding at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 844 });
		await page.goto("/ai");
		await startCapture(page, "me");
		await openMe(page);
		const settings = page.locator('[data-page-layer="me"]');
		await settled(settings);
		await expect(page.getByRole("button", { name: "Account and security", exact: true })).toBeVisible();
		const entry = await stopCapture(page);
		expect(entry.values.length).toBeGreaterThan(0);
		expect(Math.max(...entry.values.map(Math.abs))).toBeLessThan(1);
		await changeWithoutSlide(page, width === 390 ? "me" : "/me/profile", "/me/account", () =>
			page.getByRole("button", { name: "Account and security", exact: true }).click(),
		);
		await changeWithoutSlide(page, "/me/account", "/me/account/password", () =>
			page.getByRole("button", { name: /^Change password/ }).click(),
		);
		await changeWithoutSlide(page, "/me/account/password", "/me/account", () => page.keyboard.press("Escape"));
		await expect(page).toHaveURL(/\/me\/account$/);
		await expect(page.locator('[data-page-layer="/me/account/password"]')).toHaveCount(0);
	});
}

test("desktop resizing keeps platform behavior and deep links have a safe parent", async ({ page }, testInfo) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await isolate(page);
	await simulateDesktopListHost(page);
	await page.setViewportSize({ width: 1180, height: 760 });
	await page.goto("/ai");
	for (const [width, mode] of [
		[1180, "wide"],
		[820, "medium"],
		[360, "compact"],
	] as const) {
		await page.setViewportSize({ width, height: 760 });
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", mode);
		await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
	}
	await page.screenshot({ path: testInfo.outputPath("desktop-360-chat.png") });
	await page.goto("/me/account/password");
	await page.reload();
	await expect(page.getByRole("button", { name: "Back", exact: true }).last()).toBeVisible();
	await page.getByRole("button", { name: "Back", exact: true }).last().click();
	await expect(page).toHaveURL(/\/me\/account$/);
	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(/\/me$/);
});

test("a macOS Tauri host keeps desktop navigation and clears the traffic lights in settings", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await isolate(page);
	await page.setViewportSize({ width: 360, height: 760 });
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" });
		Object.defineProperty(window, "__TAURI_INTERNALS__", {
			value: {
				invoke: async (command: string) =>
					command === "get_desktop_refresh_token"
						? "public-ui-test"
						: command.endsWith("yonder-mac-permissions|login_item_status")
							? "enabled"
							: null,
				transformCallback: () => 1,
				unregisterCallback: () => undefined,
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
			},
		});
	});
	await page.goto("/ai");
	await skipDeviceWelcome(page);
	await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "compact");
	await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
	await expect(page.getByRole("region", { name: "Test Bot" })).toBeVisible();
	await openMe(page);
	await settled(panel(page, "left"));
	// The root closes at the trailing edge, far from the traffic lights; only pages pushed on it
	// carry a Back arrow at the leading edge, and that one must stay clear of them.
	const close = page.getByRole("button", { name: "Close", exact: true });
	await expect(close.locator("xpath=ancestor::header")).toHaveAttribute("data-tauri-drag-region", "true");
	expect((await close.boundingBox())?.x).toBeGreaterThan(200);
	await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "Account and security", exact: true }).click();
	await settled(panel(page, "right"));
	const back = page.getByRole("button", { name: "Back", exact: true });
	expect((await back.boundingBox())?.x).toBeGreaterThanOrEqual(76);
});

for (const hasTouch of [false, true]) {
	test.describe(hasTouch ? "touch profile" : "mouse profile", () => {
		test.use({ hasTouch });
		test("profile sections use compact capsules below the title row", async ({ page }) => {
			for (const width of [390, 1280]) {
				await page.setViewportSize({ width, height: 844 });
				await page.goto("/memory/about");
				const sections = page.getByRole("radiogroup", { name: "What AI knows about me" });
				await expect(page.getByRole("heading", { name: "What AI knows about me" })).toBeVisible();
				await expect(sections).toBeVisible();
				const titleRow = await page.locator("main header").first().boundingBox();
				const bounds = await sections.boundingBox();
				if (!titleRow || !bounds) throw new Error("Expected the title row and capsule");
				expect(bounds.y).toBeGreaterThanOrEqual(titleRow.y + titleRow.height);
				expect(bounds.height).toBeCloseTo(44, 1);
				const radios = await sections.getByRole("radio").all();
				const targets = await Promise.all(radios.map((radio) => radio.boundingBox()));
				expect(targets[0]?.width).toBeCloseTo(targets[1]?.width ?? 0, 0);
				for (const target of targets) expect(target?.height).toBeCloseTo(hasTouch ? 44 : 40, 1);
				expect((await sections.locator("input:checked + span").boundingBox())?.height).toBeCloseTo(40, 1);
				for (const pill of [sections, sections.locator("input:checked + span")]) {
					const radius = await pill.evaluate((element) =>
						Number.parseFloat(getComputedStyle(element).borderTopLeftRadius),
					);
					expect(radius).toBeGreaterThanOrEqual(26);
				}
			}
		});
	});
}

test("settings keep the active form across desktop resize and guard outside clicks", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await isolate(page);
	await page.setViewportSize({ width: 1280, height: 844 });
	await page.goto("/me/models/suppliers");
	await page.getByRole("button", { name: "Add provider", exact: true }).click();
	await expect(page.getByRole("radio", { name: "Custom", exact: true })).toBeChecked();
	const name = page.getByRole("textbox", { name: "Name", exact: true });
	await name.fill("Unsent provider");
	const settings = page.getByRole("dialog", { name: "Me", exact: true });
	const backdrop = page.locator("[data-overlay-backdrop]");
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(backdrop).toHaveCount(0);
	await expect(name).toHaveValue("Unsent provider");
	await expect(name).toBeFocused();
	await page.setViewportSize({ width: 1280, height: 844 });
	await expect(backdrop).toBeVisible();
	await expect(name).toHaveValue("Unsent provider");
	await expect(name).toBeFocused();
	const discard = page
		.getByRole("dialog", { name: "Discard changes", exact: true })
		.and(page.locator('[aria-modal="true"]'));
	await backdrop.click({ position: { x: 5, y: 100 } });
	await discard.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(discard).toHaveCount(0);
	await expect(backdrop).toHaveCount(1);
	await expect(page).toHaveURL(/\/me\/models\/suppliers\/add$/);
	await expect(settings).toBeVisible();
	await expect(name).toHaveValue("Unsent provider");
	await backdrop.click({ position: { x: 5, y: 100 } });
	await discard.getByRole("button", { name: "Discard changes", exact: true }).click();
	await expect(settings).toHaveCount(0);
	// Discarding closes the whole settings stack onto the tab it covered; that base is /ai now.
	await expect(page).toHaveURL(/\/ai$/);
});

test("reduced motion retains layered navigation and usable returns", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await isolate(page);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/ai");
	await startCapture(page, "me");
	await openMe(page);
	await settled(panel(page, "left"));
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
	const entry = await stopCapture(page);
	expect(entry.values.length).toBeGreaterThan(0);
	expect(Math.max(...entry.values.map(Math.abs))).toBeLessThan(0.1);
	await page.getByRole("button", { name: "About", exact: true }).click();
	await settled(panel(page, "right"));
	await page.getByRole("button", { name: "Back", exact: true }).click();
	await expect(page).toHaveURL(/\/me$/);
	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(/\/ai$/);
});

test("wide desktop avatar entry opens its remembered page in a centered settings dialog", async ({
	page,
}, testInfo) => {
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	await isolate(page);
	await page.setViewportSize({ width: 1180, height: 760 });
	await page.goto("/ai");
	await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "wide");
	await startCapture(page, "me", "/me/profile");
	await openMe(page);
	await expect(page).toHaveURL(/\/me\/profile$/);
	await expect(page.getByRole("dialog", { name: "Me", exact: true })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Edit profile", exact: true })).toBeVisible();
	const entry = await stopCapture(page);
	expect(entry.values.length).toBeGreaterThan(0);
	expect(Math.max(...entry.values.map(Math.abs))).toBeLessThan(1);
	expect(Math.max(...entry.childValues.map(Math.abs))).toBeLessThan(1);
	await page.screenshot({ path: testInfo.outputPath("desktop-1180-settings.png"), animations: "disabled" });
	const capturePath = testInfo.outputPath("actual-wide-avatar-transform-frames.json");
	await writeFile(capturePath, JSON.stringify(entry));
	await testInfo.attach("actual-wide-avatar-transform-frames", { path: capturePath, contentType: "application/json" });
});

test.describe("phone", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
		isMobile: true,
		hasTouch: true,
	});

	test("replacing a phone settings page at the same level slides neither layer", async ({ page }) => {
		await page.goto("/me/account");
		await settled(page.locator('[data-page-layer="/me/account"]'));
		await changeWithoutSlide(page, "/me/account", "/me/about", () =>
			page.evaluate(() => {
				history.replaceState(history.state, "", "/me/about");
				window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
			}),
		);
		await expect(page.locator('[data-page-layer="/me/account"]')).toHaveCount(0);
		await expect(page.getByRole("heading", { name: "About", exact: true })).toBeVisible();
	});

	test("a slow drag follows the finger to a stop, and letting go decides by where it is", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto("/ai");
		await openMe(page);
		const settings = panel(page, "left");
		await settled(settings);
		// Slowly out from the trailing edge, then hold: the layer stays exactly under the finger.
		const bounds = await settings.boundingBox();
		if (!bounds) throw new Error("Expected the settings layer");
		const startX = bounds.x + bounds.width - 12;
		const y = bounds.y + 200;
		await page.mouse.move(startX, y);
		await page.mouse.down();
		for (let step = 1; step <= 20; step += 1) {
			await page.mouse.move(startX - step * 7, y);
			await page.waitForTimeout(30);
		}
		const held = await translation(settings);
		expect(held).toBeLessThan(-100);
		await page.waitForTimeout(600);
		expect(Math.abs((await translation(settings)) - held)).toBeLessThan(1);
		await expect(page).toHaveURL(/\/me$/);
		// Letting go past a quarter of the width after holding still closes, with no flick needed.
		await page.mouse.up();
		await expect(page).toHaveURL(/\/ai$/);

		await openMe(page);
		await settled(settings);
		await page.mouse.move(startX, y);
		await page.mouse.down();
		for (let step = 1; step <= 6; step += 1) {
			await page.mouse.move(startX - step * 7, y);
			await page.waitForTimeout(30);
		}
		await page.waitForTimeout(300);
		await page.mouse.up();
		await settled(settings);
		await expect(page).toHaveURL(/\/me$/);
	});

	test("phone root tabs and their dock switch without a horizontal jump", async ({ page }) => {
		await isolate(page);
		await page.goto("/ai");
		const navigation = page.getByRole("navigation", { name: "Main navigation" });
		// The dock is LiquidLensBar: one track, one cell per phone tab (Chat, Records, Following).
		await expect(page.locator("[data-liquid-lens-bar] ul[data-liquid-track]")).toBeVisible();
		await expect(page.locator("[data-liquid-cell] button")).toHaveCount(3);
		for (const [label, path] of [
			["Following", /\/tasks$/],
			["Records", /\/memory$/],
			["Chat", /\/ai$/],
		] as const) {
			// The timeline title also has a LiquidLensBar. Measure only the dock and page.
			await captureHorizontalOffsets(page, "[data-mobile-dock] > [data-liquid-lens-bar], aside[data-surface]");
			await navigation.getByRole("button", { name: label, exact: true }).click();
			await expect(page).toHaveURL(path);
			await expect(navigation).toBeVisible();
			await expectStationarySurface(page);
		}
	});

	test("the records folder list stays in place across profile navigation and Back", async ({ page }, info) => {
		await page.goto("/memory");
		await page.getByRole("radio", { name: "Revisit" }).click();
		await page.getByRole("button", { name: "Files", exact: true }).click();
		await page.getByRole("link", { name: "Browse folders" }).click();
		const profile = page.getByRole("button", { name: "What AI knows about me" });
		await captureHorizontalOffsets(page, "aside[data-surface]");
		for (const back of [() => page.getByRole("button", { name: "Back", exact: true }).click(), () => page.goBack()]) {
			await profile.click();
			await expect(page).toHaveURL(/\/memory\/about$/);
			await settled(panel(page, "right"));
			await back();
			await expect(page).toHaveURL(/\/memory\?view=folders$/);
			await expect(panel(page, "right")).not.toBeVisible();
			await expect(profile).toBeVisible();
		}
		await expectStationarySurface(page);
		await page.screenshot({ path: info.outputPath("folder-back.png"), animations: "disabled" });
	});

	test("a profile opened directly returns to Records without a folder visit", async ({ page }) => {
		await page.goto("/memory/about");
		await page.getByRole("button", { name: "Back", exact: true }).click();
		await expect(page).toHaveURL(/\/memory$/);
		await expect(page.getByRole("radio", { name: "Records", exact: true })).toBeChecked();
	});

	test("profile sections use their own row below the mobile top bar", async ({ page }, testInfo) => {
		await isolateChat(page, { locale: "zh-CN" });
		await page.route("**/v1/memory/files/content?*", (route) =>
			route.fulfill({ json: { path: new URL(route.request().url()).searchParams.get("path"), content: "" } }),
		);
		await page.goto("/memory/about");
		for (const [label, option, path, screenshot] of [
			["AI 对我的了解", "近期", "/memory/about", "phone-profile-zh.png"],
		]) {
			const sections = page.getByRole("radiogroup", { name: label, exact: true });
			await expect(sections).toBeVisible();
			await expect(page.locator("header").getByRole("radiogroup")).toHaveCount(0);
			const headerBottom = await page
				.getByRole("main")
				.locator("header")
				.evaluate((header) => header.getBoundingClientRect().bottom);
			const bounds = await sections.boundingBox();
			expect(bounds?.y).toBeGreaterThanOrEqual(headerBottom);
			expect(bounds?.height).toBeCloseTo(44, 1);
			expect(bounds?.width).toBeGreaterThanOrEqual(350);
			const radios = await sections.getByRole("radio").all();
			const targets = await Promise.all(radios.map((radio) => radio.boundingBox()));
			// Segments share the row equally.
			for (const target of targets) {
				expect(target?.width).toBeCloseTo(targets[0]?.width ?? 0, 0);
				expect(target?.height).toBeCloseTo(44, 1);
				expect(target?.width).toBeGreaterThan((bounds?.width ?? 0) / targets.length - 12);
			}
			await sections.getByRole("radio", { name: option, exact: true }).click();
			await expect(page).toHaveURL(new RegExp(`${path}$`));
			await expect(sections.getByRole("radio", { name: option, exact: true })).toBeChecked();
			const pills = await sections.evaluate((group) =>
				[group, ...group.querySelectorAll("label"), group.querySelector("input:checked + span")].map((element) => {
					if (!element) throw new Error("Expected the selected section");
					const style = getComputedStyle(element);
					return {
						height: element.getBoundingClientRect().height,
						radius: Math.min(
							...[
								style.borderTopLeftRadius,
								style.borderTopRightRadius,
								style.borderBottomLeftRadius,
								style.borderBottomRightRadius,
							].map(Number.parseFloat),
						),
					};
				}),
			);
			for (const pill of pills) expect(pill.radius).toBeGreaterThanOrEqual(pill.height / 2);
			await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
			await page.screenshot({ path: testInfo.outputPath(screenshot) });
		}
	});

	test("mobile navigation keeps its dock while settings and details use opposing layers", async ({
		page,
	}, testInfo) => {
		// The tabs are hidden while the sheet or a layer covers them; keep this test at the root.
		await page.goto("/ai");
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
		await openMe(page);
		await settled(panel(page, "left"));
		await page.screenshot({ path: testInfo.outputPath("phone-390-settings.png") });
		await page.getByRole("button", { name: "About", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/about$/);
		await settled(panel(page, "right"));
		await page.screenshot({ path: testInfo.outputPath("phone-390-about.png") });
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/\/me$/);
		await page.keyboard.press("Escape");
		await expect(page).toHaveURL(/\/ai$/);
		await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
		await expect(page.locator("[data-liquid-lens-bar] ul[data-liquid-track]")).toBeVisible();
		await expect(page.locator("[data-liquid-cell] button")).toHaveCount(3);
	});

	test("a wrong-direction swipe on a child page does not dismiss the settings stack", async ({ page }) => {
		await page.goto("/ai");
		await openMe(page);
		await settled(panel(page, "left"));
		await page.getByRole("button", { name: "About", exact: true }).click();
		// The chat's detail layer is also on the right; drag the About page itself.
		const about = page.locator('[data-page-layer="/me/about"]');
		await settled(about);
		await drag(page, about, -190);
		await expect(page).toHaveURL(/\/me\/about$/);
		await expect.poll(() => translation(panel(page, "left"))).toBeCloseTo(0, 0);
		await page.mouse.move(12, 215);
		await page.mouse.down();
		await page.mouse.move(76, 215);
		await expect.poll(() => translation(about)).toBeCloseTo(64, 0);
		await page.mouse.move(172, 215);
		await page.mouse.up();
		await expect(page).toHaveURL(/\/me$/);
	});

	test("button and system Back slide each phone settings page out towards its entry edge", async ({
		page,
	}, testInfo) => {
		await page.goto("/ai");
		await startCapture(page, "me");
		await openMe(page);
		await settled(panel(page, "left"));
		// The capture starts before the tap; let it see the entry animation even when it starts late.
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		const meEntry = await stopCapture(page);
		expect(Math.min(...meEntry.values)).toBeLessThan(-20);
		const width = await panel(page, "left").evaluate((element) => element.getBoundingClientRect().width);
		expect(Math.min(...meEntry.values)).toBeGreaterThanOrEqual(-width - 1);
		await startCapture(page, "/me/about");
		await page.getByRole("button", { name: "About", exact: true }).click();
		// Two right layers are mounted (the chat and the pushed page); wait on this one by its key.
		await settled(page.locator('[data-page-layer="/me/about"]'));
		const childEntry = await stopCapture(page);
		expect(childEntry.values.length).toBeGreaterThan(0);
		expect(Math.max(...childEntry.values)).toBeGreaterThan(20);
		expect(Math.max(...childEntry.values)).toBeLessThanOrEqual(width + 1);
		await startCapture(page, "/me/about");
		await page.getByRole("button", { name: "Back", exact: true }).click();
		await expect(page.locator('[data-page-layer="/me/about"]')).not.toBeVisible();
		const childExit = await stopCapture(page);
		expect(Math.max(...childExit.values)).toBeGreaterThan(20);
		await startCapture(page, "me");
		await page.keyboard.press("Escape");
		await expect(page.locator('[data-page-layer="me"]')).not.toBeVisible();
		// The stack returns to where it was opened from: the chat at /ai.
		await expect(page).toHaveURL(/\/ai$/);
		const meExit = await stopCapture(page);
		expect(Math.min(...meExit.values)).toBeLessThan(-20);
		const capturePath = testInfo.outputPath("actual-transform-frames.json");
		await writeFile(capturePath, JSON.stringify({ meEntry, childEntry, childExit, meExit }));
		await testInfo.attach("actual-transform-frames", { path: capturePath, contentType: "application/json" });
	});

	// A short phone viewport leaves the settings list long enough to scroll. It is declared here
	// rather than resized after load: Chromium's touch emulation drops the first scroll gesture when
	// the viewport changes size mid-session, which has nothing to do with the app.
	test.describe("short phone", () => {
		test.use({ viewport: { width: 390, height: 420 } });

		// CDP touch injection needs its own quiet page; under the sharded suite the first gesture is
		// swallowed and the list never scrolls. It is a different axis from the back gesture, which the
		// drawer tests above already cover, so it only runs when asked for explicitly.
		test.skip(!process.env.E2E_TOUCH_GESTURES, "needs E2E_TOUCH_GESTURES=1 and a quiet page");
		test("vertical touch scrolling at the drawer edge does not start a back gesture", async ({ page }) => {
			await page.goto("/ai");
			await openMe(page);
			const left = panel(page, "left");
			await settled(left);
			const session = await page.context().newCDPSession(page);
			await session.send("Input.dispatchTouchEvent", {
				type: "touchStart",
				touchPoints: [{ x: 378, y: 350 }],
			});
			for (let index = 1; index <= 12; index += 1) {
				await session.send("Input.dispatchTouchEvent", {
					type: "touchMove",
					touchPoints: [{ x: 378, y: 350 - index * 16 }],
				});
				await page.waitForTimeout(16);
			}
			await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await expect
				.poll(() =>
					left.evaluate((element) => Math.max(...[...element.querySelectorAll("div")].map((div) => div.scrollTop))),
				)
				.toBeGreaterThan(50);
			await expect(page).toHaveURL(/\/me$/);
			await expect.poll(() => translation(left)).toBeCloseTo(0, 0);
		});
	});
});

test("profile edits guard navigation and clear a private birthday", async ({ page }) => {
	await isolate(page);
	const saved = {
		member: { ...member },
		bot,
		birthday: "02-29" as string | null,
		hasPassword: true,
		signInMethods: [],
		settings: { locale: "en", theme: "light" },
	};
	const changes: unknown[] = [];
	await page.route("**/v1/me", (route) => {
		if (route.request().method() === "PATCH") {
			const patch = route.request().postDataJSON();
			changes.push(patch);
			if ("birthday" in patch) saved.birthday = patch.birthday;
			if ("displayName" in patch) saved.member.displayName = patch.displayName;
		}
		return route.fulfill({ json: saved });
	});
	await page.setViewportSize({ width: 1280, height: 844 });
	await page.goto("/me/profile");
	const name = page.getByRole("textbox", { name: "Display name" });
	const birthday = page.getByRole("button", { name: "Birthday", exact: true });
	await expect(birthday).toContainText("Feb 29");
	await name.fill("River");
	await page.getByRole("button", { name: "General", exact: true }).click();
	const discard = page.getByRole("dialog", { name: "Discard changes", exact: true });
	await discard.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(name).toHaveValue("River");
	await page.getByRole("button", { name: "Clear birthday" }).click();
	expect(changes).toHaveLength(0);
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page.getByText("Saved", { exact: true })).toBeVisible();
	expect(changes).toEqual([{ displayName: "River", birthday: null }]);
	await page.getByRole("button", { name: "General", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/general$/);
	await page.getByRole("button", { name: "Edit profile", exact: true }).click();
	await expect(birthday).toContainText("Only you");
	await expect(name).toHaveValue("River");
});
