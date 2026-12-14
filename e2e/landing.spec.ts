import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { bodies, isolateChat } from "./chat-fixture.ts";

const { version } = JSON.parse(readFileSync(new URL("../apps/web/package.json", import.meta.url), "utf8")) as {
	version: string;
};
const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130 Safari/537.36";
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36";
/** A desktop browser the page has no installer for: unknown platform, the neutral "Download" action. */
const linux = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36";
const downloadRoot = `https://dl.zethai.cn/desktop/${version}/Yonder_${version}`;
const androidApk = "https://dl.zethai.cn/android/yonder-android.apk";

test.use({ locale: "en-US", userAgent: mac });

async function expectPublicNavigation(page: Page) {
	await expect(page.locator('a[href^="/ai"]')).toHaveCount(1);
	const web = page.locator(".bar .tools").getByRole("link", { name: /^(打开网页版|网页版|Web app)$/ });
	await expect(web).toBeVisible();
	await expect(web).toHaveAttribute("href", "/ai");
	await expect(
		page.locator('a[href^="/sign-in"]:not(.downloads-ios a), a[href^="/messages"], .nav-login, .web-login'),
	).toHaveCount(0);
	await expect(
		page.getByRole("link", { name: /^(登录|打开应用|体验网页版|Log in|Open app|Web preview)$/i }),
	).toHaveCount(0);
}

for (const path of ["/", "/download", "/download/"]) {
	test(`${path} renders the web entry before application modules load`, async ({ page }) => {
		await page.route("**/assets/*.js", (route) => route.abort());
		await page.goto(path);
		await expect(page.getByRole("heading", { name: "Yonder remembers every day." })).toBeVisible();
		await expect(page.getByRole("link", { name: "Web app", exact: true })).toHaveAttribute("href", "/ai");
		await expectPublicNavigation(page);
		await expect(page.getByRole("link", { name: "Download Yonder" })).toHaveAttribute("href", "/download");
	});
}

for (const width of [320, 390, 1440]) {
	test(`home at ${width}px paints one responsive coast before modules and retains the hero geometry`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const images: string[] = [];
		page.on("request", (request) => {
			if (/\/coast[^/]*\.webp/.test(request.url())) images.push(new URL(request.url()).pathname);
		});
		let resume = () => {};
		const blocked = new Promise<void>((resolve) => {
			resume = resolve;
		});
		await page.route("**/assets/*.js", async (route) => {
			await blocked;
			await route.continue();
		});
		await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
		const geometry = () =>
			page
				.locator(".bar, .bar .lang, .bar .web-app, .bar .pill, .intro h1, .intro p, .lp-download-main")
				.evaluateAll((nodes) =>
					nodes.map((node) => {
						const { x, y, width, height } = node.getBoundingClientRect();
						return [x, y, width, height].map(Math.round);
					}),
				);
		await page.goto("/", { waitUntil: "commit" });
		const hero = page.locator("[data-landing-intro]");
		try {
			await expect(hero.locator(".coast")).toBeInViewport();
			await expect(hero.locator(".coast")).toHaveCSS("background-image", /data:image\/webp;base64,/);
			for (const cta of await hero.locator("[data-intro-download]").all()) {
				await expect(cta).toBeInViewport();
				await expect(cta).toHaveCSS("color", "rgb(255, 255, 255)");
			}
			await expect
				.poll(() => images)
				.toEqual([
					width < 780
						? expect.stringMatching(/^\/assets\/coast-mobile-/)
						: expect.stringMatching(/^\/assets\/coast-(?!mobile-)/),
				]);
			await expect(hero.getByRole("link", { name: "Web app", exact: true })).toBeInViewport({ ratio: 1 });
			const before = await geometry();
			resume();
			await expect(page.locator(".lp-hero")).toBeVisible();
			await page.waitForLoadState("load");
			expect(await geometry()).toEqual(before);
			expect(images).toHaveLength(1);
		} finally {
			resume();
		}
	});
}

test("the Chinese marketing intro stays off protected routes and native shells", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "zh-CN"));
	await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
	await page.goto("/");
	const hero = page.locator(".lp-hero");
	await expect(hero.locator('h1 img[src="/favicon.svg"]')).toBeVisible();
	await expect(hero.getByRole("heading", { name: "Yonder 记住你走过的每一天" })).toBeVisible();
	const web = page.getByRole("link", { name: "打开网页版", exact: true });
	await expect(web).toBeVisible();
	const before = await web.boundingBox();
	await expectPublicNavigation(page);
	await page.route("**/assets/*.js", (route) => route.abort());
	await page.reload();
	await expect(page.getByRole("heading", { name: "Yonder 记住你走过的每一天" })).toBeVisible();
	await expectPublicNavigation(page);
	expect(await web.boundingBox()).toEqual(before);
	await expect(page.getByRole("link", { name: "下载 Yonder", exact: true })).toHaveAttribute("href", "/download");
	const images: string[] = [];
	page.on("request", (request) => {
		if (request.url().includes("coast")) images.push(request.url());
	});
	await page.goto("/messages/main");
	await expect(page.getByRole("heading", { name: "Yonder 记住你走过的每一天" })).toHaveCount(0);
	await page.addInitScript(() => Object.assign(window, { __TAURI_INTERNALS__: {} }));
	await page.goto("/");
	await expect(page.locator("[data-landing-intro]")).toHaveCount(0);
	expect(images).toEqual([]);
});

test("the filing appears in both languages on the filed host only", async ({ page, baseURL }, info) => {
	await page.route(/^https:\/\/(yonderbot\.net|yonder\.zethai\.cn)\//, async (route) => {
		const { pathname, search } = new URL(route.request().url());
		const response = await route.fetch({ url: new URL(pathname + search, baseURL).href });
		await route.fulfill({ response });
	});
	const filing = page.locator("footer").getByRole("link", { name: /鄂ICP备2026027205号-2/ });
	await page.goto("https://yonderbot.net/");
	await expect(filing).toHaveText("ICP filing: 鄂ICP备2026027205号-2");
	await expect(filing).toHaveAttribute("href", "https://beian.miit.gov.cn/");
	await page.getByRole("button", { name: "Language", exact: true }).click();
	await page.getByRole("menuitem", { name: "中文", exact: true }).click();
	await expect(filing).toHaveText("鄂ICP备2026027205号-2");
	await page.locator("footer").screenshot({ path: info.outputPath("yonderbot-icp-footer.png") });
	for (const url of ["https://yonder.zethai.cn/", "/"]) {
		await page.goto(url);
		await expect(page.locator("footer")).toBeVisible();
		await expect(filing).toHaveCount(0);
	}
});

async function watchDownloads(page: Page) {
	await page.addInitScript(() => {
		const seen: string[] = [];
		Object.assign(window, { seenDownloadLinks: seen });
		new MutationObserver(() => {
			for (const link of document.querySelectorAll("a[href]")) {
				const href = link.getAttribute("href") ?? "";
				if (/\.(dmg|exe|apk)(?:$|[?#])/i.test(href)) seen.push(href);
			}
		}).observe(document, { childList: true, attributes: true, subtree: true });
	});
}

async function seenDownloads(page: Page): Promise<string[]> {
	return page.evaluate(() => (window as unknown as { seenDownloadLinks: string[] }).seenDownloadLinks);
}

test.describe("desktop landing", () => {
	test.use({ userAgent: mac, locale: "en-US" });

	test("keeps the local installer after downloading for another platform", async ({ page }, info) => {
		await watchDownloads(page);
		await page.goto("/?next=%2Fother");
		await expect(page.locator(".lp-hero").getByRole("link", { name: "Download Yonder" })).toHaveAttribute(
			"href",
			`${downloadRoot}_aarch64.dmg`,
		);
		await expect(page.locator('.lp-hero a[href="/sign-in"]')).toHaveCount(0);
		const seen = await seenDownloads(page);
		expect(seen).toContain(`${downloadRoot}_aarch64.dmg`);
		expect(seen.every((href) => href === `${downloadRoot}_aarch64.dmg`)).toBe(true);
		await page.keyboard.press("Tab");
		await expect(page.locator(":focus-visible")).toHaveCount(1);
		const actions = page.locator(".lp-hero .lp-download");
		await expect(actions.getByRole("link")).toHaveCount(1);
		await expectPublicNavigation(page);
		await expect(actions.locator(".lp-download-note, .lp-download-links, details")).toHaveCount(0);
		await page.screenshot({ path: info.outputPath("public-desktop-buttons.png") });
		const windows = `${downloadRoot}_x64-setup.exe`;
		await page.route(windows, (route) => route.fulfill({ status: 204 }));
		const options = actions.getByRole("button", { name: "Download options" });
		await options.click();
		const menu = actions.getByRole("menu", { name: "Download options" });
		await expect(menu.getByRole("menuitem")).toHaveText([
			"macOS · Apple silicon",
			"Windows · 64-bit Windows 10+",
			"Android",
			"iOS",
		]);
		await page.screenshot({ path: info.outputPath("public-desktop-menu.png") });
		const request = page.waitForRequest(windows);
		await menu.getByRole("menuitem", { name: /Windows/ }).click();
		await request;
		await expect(page.locator(".lp-hero").getByRole("link", { name: "Download Yonder" })).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("yonder.landing.platform"))).toBeNull();
		// A preference saved by an older client should not override the local installer.
		await page.evaluate(() =>
			localStorage.setItem(
				"yonder.landing.platform",
				JSON.stringify({ platform: "windows", expiresAt: Date.now() + 86400000 }),
			),
		);
		await page.reload();
		await expect(page.locator('.lp a[href$=".dmg"]')).toHaveCount(4);
	});
});

test.describe("in-app landing", () => {
	test.use({
		userAgent: `${iphone} MicroMessenger/8.0`,
		locale: "zh-CN",
		permissions: ["clipboard-read", "clipboard-write"],
	});

	test("keeps the copy-link flow and never shows installer controls in WeChat", async ({ page }) => {
		await watchDownloads(page);
		await page.goto("/");
		await expect(page.locator(".lp-hero, #get").getByRole("link")).toHaveCount(0);
		await expect(page.locator(".lp-hero").getByText("在微信中，点右上角 ···，选在浏览器打开。")).toBeVisible();
		// Embedded browsers get an in-page browser hint, never installer links.
		await expect(page.locator(".lp-nav").getByRole("link", { name: "下载", exact: true })).toHaveAttribute(
			"href",
			"#get",
		);
		await expect(page.getByRole("button", { name: "下载选项" })).toHaveCount(0);
		await expect(page.locator(".lp-download-links, .lp-download-split")).toHaveCount(0);
		await expect(page.locator('a[href$=".exe"], a[href$=".dmg"], a[href$=".apk"]')).toHaveCount(0);
		expect(await seenDownloads(page)).toEqual([]);
		await page.getByRole("button", { name: "复制链接" }).click();
		await expect(page.getByRole("status").filter({ hasText: /^已复制$/ })).toBeVisible();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL("/download", page.url()).href);
	});
});

test("iPhone shows both TestFlight steps without automatically leaving the page", async ({ browser }, info) => {
	const context = await browser.newContext({
		userAgent: iphone,
		locale: "en-US",
		hasTouch: true,
		viewport: { width: 390, height: 844 },
	});
	const page = await context.newPage();
	try {
		await page.goto("/");
		const actions = page.locator(".lp-hero .lp-download");
		await expect(actions.getByRole("link", { name: "Download Yonder" })).toHaveAttribute("href", "#get");
		await expect(actions.getByRole("link")).toHaveCount(1);
		await expect(actions.locator(".lp-download-note, .lp-download-links, details")).toHaveCount(0);
		await page.screenshot({ path: info.outputPath("public-iphone-buttons.png") });
		await actions.getByRole("button", { name: "Download options" }).tap();
		await expect(actions.getByRole("menuitem", { name: "Android" })).toBeVisible();
		await page.screenshot({ path: info.outputPath("public-iphone-menu.png") });
		await page.keyboard.press("Escape");
		await actions.getByRole("link").tap();
		await expect(page.locator(".downloads-ios")).toBeInViewport();
		const external: string[] = [];
		await page.route("https://*.apple.com/**", (route) => {
			external.push(route.request().url());
			return route.abort();
		});
		await page.goto("/download");
		await expect(page).toHaveURL(/\/#get$/);
		const steps = page.locator("#get");
		await expectPublicNavigation(page);
		await expect(steps.getByRole("link", { name: "Sign in to get the beta link" })).toHaveAttribute(
			"href",
			"/sign-in?next=%2Fdownload%3Fplatform%3Dios",
		);
		await expect(steps.getByRole("listitem")).toHaveCount(2);
		await expect(steps.getByRole("link").first()).toHaveAttribute(
			"href",
			"https://apps.apple.com/app/testflight/id899247664",
		);
		expect(await page.content()).not.toContain("8C5Y9KHQ");
		expect(external).toEqual([]);
	} finally {
		await context.close();
	}
});

test("unknown desktop platforms see all available downloads without a false recommendation", async ({ browser }) => {
	// The runner's own agent is a desktop one (`Macintosh` on macOS), which would get a real
	// recommendation. Linux is the platform the page has no installer for, so it is the only one
	// that exercises the fallback on every machine.
	const context = await browser.newContext({ userAgent: linux, locale: "en-US" });
	const page = await context.newPage();
	try {
		await page.goto("/");
		const actions = page.locator(".lp-hero .lp-download");
		// No installer matches; keep visitors on the same page.
		await expect(actions.getByRole("link", { name: "Download Yonder", exact: true })).toHaveAttribute("href", "#get");
		await actions.getByRole("button", { name: "Download options" }).click();
		await expect(actions.getByRole("menuitem")).toHaveCount(4);
	} finally {
		await context.close();
	}
});

test("Android offers only native downloads", async ({ browser }) => {
	const context = await browser.newContext({ userAgent: android, locale: "en-US" });
	const page = await context.newPage();
	await page.goto("/");
	await expectPublicNavigation(page);
	await expect(page.locator(".lp-hero").getByRole("link", { name: "Download Yonder" })).toHaveAttribute(
		"href",
		androidApk,
	);
	await context.close();
});

test("the shared download section is passive at #get and starts once at /download even without the API", async ({
	page,
}) => {
	await page.route("**/v1/**", (route) => route.abort());
	let requests = 0;
	await page.route(`${downloadRoot}_aarch64.dmg`, (route) => {
		requests++;
		return route.fulfill({ status: 204 });
	});
	await page.goto("/#get");
	const section = page.locator("#get");
	await expect(section.locator(".downloads-primary")).toBeInViewport();
	expect(requests).toBe(0);
	await page.goto("/download");
	await expect(page.locator(".lp-hero")).toBeAttached();
	await expect.poll(() => requests).toBe(1);
	await expect(section.getByRole("link", { name: "Download for macOS" })).toHaveAttribute(
		"href",
		`${downloadRoot}_aarch64.dmg`,
	);
	await expect(page.locator(".downloads-list")).toContainText(`Version ${version}`);
	await expect(page.locator(".downloads-list")).toContainText("Apple silicon");
	await expect(section.locator('a[href$=".exe"], a[href$=".apk"]')).toHaveCount(0);
	await page.getByRole("button", { name: "Other platforms" }).click();
	await expect(page.getByRole("menuitem")).toHaveText(["Windows", "Android", "iOS"]);
	expect(requests).toBe(1);
});

test("Windows x64 downloads directly without web or security bypass prompts", async ({ browser }) => {
	const page = await browser.newPage({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", locale: "en-US" });
	try {
		const installer = `${downloadRoot}_x64-setup.exe`;
		await page.route(installer, (route) => route.fulfill({ status: 204 }));
		const request = page.waitForRequest(installer);
		await page.goto("/download");
		await request;
		await expect(page.locator("#get .downloads-primary")).toHaveAttribute("href", installer);
		await expect(page.locator("#get")).not.toContainText(/SmartScreen|Run anyway|仍要运行/i);
		await expectPublicNavigation(page);
	} finally {
		await page.close();
	}
});

test("a shell without a session goes to sign in", async ({ page }) => {
	await page.addInitScript(() => {
		Object.assign(window, { __TAURI_INTERNALS__: { invoke: async () => null } });
	});
	await page.goto("/");
	await expect(page).toHaveURL(/\/sign-in$/);
	await expect(page.getByRole("link", { name: /All downloads|全部下载/ })).toHaveCount(0);
});

test("a shell with stored credentials enters the app while session refresh hangs", async ({ page }) => {
	let release = () => {};
	const pending = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.addInitScript(() => {
		Object.assign(window, { __TAURI_INTERNALS__: { invoke: async () => "test-token" } });
	});
	await page.route("**/v1/auth/refresh", async (route) => {
		await pending;
		await route.abort();
	});
	const requested = page.waitForRequest("**/v1/auth/refresh", { timeout: 5000 });
	try {
		await page.goto("/", { waitUntil: "domcontentloaded" });
		await requested;
		await expect(page).toHaveURL(/\/ai$/);
		await expect(page.getByRole("link", { name: /All downloads|全部下载/ })).toHaveCount(0);
	} finally {
		release();
	}
});

test("a returning visitor opens the web app directly without checking the session on the landing page", async ({
	page,
	context,
	baseURL,
}) => {
	await isolateChat(page);
	if (!baseURL) throw new Error("Missing browser fixture origin");
	await context.addCookies([{ name: "test-landing-session", value: "returning", url: baseURL, httpOnly: true }]);
	let refreshes = 0;
	await page.route("**/v1/auth/refresh", async (route) => {
		const cookie = await route.request().headerValue("cookie");
		expect(cookie).toContain("test-landing-session=returning");
		refreshes++;
		await route.fallback();
	});
	await page.goto("/#story");
	await expect(page.locator(".lp-nav").getByRole("link", { name: "下载", exact: true })).toHaveAttribute(
		"href",
		`${downloadRoot}_aarch64.dmg`,
	);
	await expectPublicNavigation(page);
	await page.reload({ waitUntil: "networkidle" });
	await expect(page).toHaveURL(/\/#story$/);
	await expectPublicNavigation(page);
	expect(refreshes).toBe(0);
	const signIns: string[] = [];
	page.on("framenavigated", (frame) => {
		if (frame === page.mainFrame() && new URL(frame.url()).pathname === "/sign-in") signIns.push(frame.url());
	});
	await page.getByRole("link", { name: "打开网页版", exact: true }).click();
	await expect(page).toHaveURL("/ai");
	await expect(page.getByText(bodies.question)).toBeVisible();
	expect(signIns).toEqual([]);
	await page.goto("/messages/main?from=test#item");
	await expect(page).toHaveURL(/\/ai\?from=test#item$/);
});

for (const [device, userAgent, platform, installer, icon] of [
	["macOS", mac, "macOS", `${downloadRoot}_aarch64.dmg`, "laptop"],
	["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Windows", `${downloadRoot}_x64-setup.exe`, "monitor"],
	["Android", android, "Android", androidApk, "smartphone"],
	["iOS", iphone, "iOS", "#get", "smartphone"],
] as const) {
	test(`the signed-in ${device} hero keeps its native download action`, async ({ browser }) => {
		const context = await browser.newContext({ userAgent });
		const page = await context.newPage();
		try {
			await isolateChat(page);
			await page.goto("/");
			const actions = page.locator(".lp-hero .lp-download");
			const installerLink = actions.getByRole("link", { name: "下载 Yonder", exact: true });
			await expect(installerLink).toHaveAttribute("href", installer);
			await expect(installerLink).toHaveAttribute("title", `下载 ${platform} 版`);
			await expect(installerLink.locator(`svg.lucide-${icon}`)).toHaveAttribute("aria-hidden", "true");
			await expectPublicNavigation(page);
			await expect(actions.getByRole("link")).toHaveCount(1);
			await expect(actions.locator(".lp-download-note, .lp-download-links, details")).toHaveCount(0);
			if (device === "iOS") {
				await installerLink.click();
				await expect(page.locator(".downloads-ios")).toBeInViewport();
				await expect(page.getByRole("link", { name: "加入 Yonder 内测" })).toHaveAttribute(
					"href",
					"https://testflight.apple.com/join/8C5Y9KHQ",
				);
				return;
			}
			await expect(page.locator(`.lp a[href="${installer}"]`)).toHaveCount(4);
			await page.route(installer, (route) => route.fulfill({ status: 204 }));
			const request = page.waitForRequest(installer);
			await page.locator(".lp-nav").getByRole("link", { name: "下载", exact: true }).click();
			await request;
			await expect(page).toHaveURL(/\/$/);
		} finally {
			await context.close();
		}
	});
}

test("the macOS split download supports keyboard selection of the existing Windows installer", async ({ browser }) => {
	const context = await browser.newContext({ userAgent: mac });
	const page = await context.newPage();
	try {
		await isolateChat(page);
		const windows = `${downloadRoot}_x64-setup.exe`;
		await page.route(windows, (route) => route.fulfill({ status: 204 }));
		await page.goto("/");
		const options = page.getByRole("button", { name: "下载选项", exact: true });
		const menu = page.getByRole("menu", { name: "下载选项", exact: true });
		await options.focus();
		await options.press("ArrowDown");
		await expect(menu.getByRole("menuitem")).toHaveText([
			"macOS · Apple silicon",
			"Windows · 64 位 Windows 10 及以上",
			"Android",
			"iOS",
		]);
		await expect(menu.getByRole("menuitem", { name: /macOS/ })).toBeFocused();
		await expect(menu.locator("svg[aria-hidden='true']")).toHaveCount(4);
		await expect(menu.getByRole("menuitem", { name: /Windows/ }).locator("svg.lucide-monitor")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);
		await expect(options).toBeFocused();
		await options.press("Enter");
		await page.keyboard.press("ArrowDown");
		await expect(menu.getByRole("menuitem", { name: /Windows/ })).toBeFocused();
		const request = page.waitForRequest(windows);
		await page.keyboard.press("Enter");
		await request;
	} finally {
		await context.close();
	}
});

test("the mobile split opens by touch and selects the Android package without replacing the iOS recommendation", async ({
	browser,
}) => {
	const context = await browser.newContext({
		userAgent: iphone,
		hasTouch: true,
		viewport: { width: 390, height: 844 },
	});
	const page = await context.newPage();
	try {
		await isolateChat(page);
		await page.route(androidApk, (route) => route.fulfill({ status: 204 }));
		await page.goto("/");
		const options = page.getByRole("button", { name: "下载选项", exact: true });
		await options.tap();
		const menu = page.getByRole("menu", { name: "下载选项", exact: true });
		await expect(menu).toBeInViewport({ ratio: 1 });
		const request = page.waitForRequest(androidApk);
		await menu.getByRole("menuitem", { name: "Android", exact: true }).tap();
		await request;
		await expect(page.locator(".lp-hero").getByRole("link", { name: "下载 Yonder", exact: true })).toHaveAttribute(
			"href",
			"#get",
		);
	} finally {
		await context.close();
	}
});

for (const lang of ["zh-CN", "en"] as const) {
	test(`mobile navigation keeps the web app separate from native download menus in ${lang}`, async ({ page }) => {
		await page.addInitScript((language) => localStorage.setItem("yonder.locale", language), lang);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto("/");
		await page.locator(".bar .menu").click();
		await expect(page.locator(".flyout")).toBeVisible();
		await expectPublicNavigation(page);
		await page.keyboard.press("Escape");
		await page.locator(".lp-download-toggle").click();
		await expect(page.getByRole("menuitem")).toHaveCount(4);
		await expect(page.getByRole("menuitem", { name: /网页|登录|web|log in/i })).toHaveCount(0);
		await page.getByRole("menuitem", { name: "iOS" }).click();
		await expect(page.locator("#get .downloads-ios")).toBeInViewport();
		await expectPublicNavigation(page);
	});
}

test("a guest opens the web app in this tab and returns to /ai after signing in", async ({ page }) => {
	await isolateChat(page);
	await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }), { times: 1 });
	await page.route("**/v1/auth/password", (route) =>
		route.fulfill({ json: { accessToken: "isolated-landing-session", expiresIn: 3600, isNewAccount: false } }),
	);
	await page.goto("/?next=%2Fother");
	await page.locator(".lp-nav").getByRole("link", { name: "打开网页版", exact: true }).click();
	await expect(page).toHaveURL("/sign-in?next=%2Fai");
	await page.locator("#sign-in-phone").fill("13800138000");
	await page.getByRole("button", { name: "用密码登录" }).click();
	await page.locator("#sign-in-password").fill("fixture-only");
	await page.locator("form .auth-primary").click();
	await expect(page).toHaveURL("/ai");
	await expect(page.getByText(bodies.question)).toBeVisible();
});

test("the beta landing keeps the web entry and sign-in on the beta channel", async ({ page }) => {
	await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
	await page.goto("/beta/");
	const web = page.locator(".lp-nav").getByRole("link", { name: "Web app", exact: true });
	await expect(web).toHaveAttribute("href", "/beta/ai");
	await web.click();
	await expect(page).toHaveURL("/beta/sign-in?next=%2Fai");
});

test.describe("compact web entry", () => {
	test.use({ hasTouch: true, userAgent: iphone, viewport: { width: 320, height: 700 } });

	for (const locale of ["en", "zh-CN"]) {
		test(`the scrolled download header fits and opens the web app by touch in ${locale}`, async ({ page }) => {
			await page.addInitScript((lang) => localStorage.setItem("yonder.locale", lang), locale);
			await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
			await page.goto("/download");
			await expect(page).toHaveURL("/#get");
			const header = page.locator(".lp-nav.scrolled");
			const web = header.getByRole("link", { name: locale === "en" ? "Web app" : "网页版", exact: true });
			await expect(web).toBeInViewport({ ratio: 1 });
			const boxes = await header.evaluate(async (bar) => {
				await Promise.all(bar.getAnimations().map((animation) => animation.finished));
				return Array.from(bar.querySelectorAll(".wordmark, .lang, .web-app, .pill, .menu"), (node) =>
					node.getBoundingClientRect().toJSON(),
				);
			});
			await expect(header.locator(".wordmark img")).toHaveCSS("width", "24px");
			expect(boxes).toHaveLength(5);
			for (const [index, box] of boxes.entries()) {
				expect(box.left).toBeGreaterThan(boxes[index - 1]?.right ?? 0);
				expect(box.right).toBeLessThan(320);
				expect(box.top + box.height / 2).toBeCloseTo(boxes[0].top + boxes[0].height / 2, 0);
			}
			expect(boxes[2].width).toBeGreaterThanOrEqual(44);
			expect(boxes[2].height).toBeGreaterThanOrEqual(38);
			await web.tap();
			await expect(page).toHaveURL("/sign-in?next=%2Fai");
		});
	}
});

test("direct guest sign-in and protected deep-link redirect remain intact", async ({ page }) => {
	await page.route("**/v1/auth/refresh", (route) =>
		route.fulfill({ status: 401, json: { error: { code: "unauthorized" } } }),
	);
	await page.goto("/");
	await expect(page.locator(".lp-nav")).toBeVisible();
	await expectPublicNavigation(page);
	await page.goto("/sign-in");
	await expect(page).toHaveURL(/\/sign-in$/);
	await page.goto("/messages/main?from=test#item");
	await expect(page).toHaveURL(/\/sign-in\?next=/);
	expect(new URL(page.url()).searchParams.get("next")).toBe("/messages/main?from=test#item");
});

test("the header keeps web, download and language controls usable at 320 px", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 700 });
	await isolateChat(page);
	await page.goto("/");
	const header = page.locator(".lp-nav");
	const language = header.getByRole("button", { name: "语言", exact: true });
	const menu = header.getByRole("menu", { name: "语言", exact: true });
	const chineseDownload = header.getByRole("link", { name: "下载", exact: true });
	const englishDownload = header.getByRole("link", { name: "Download", exact: true });
	await expectPublicNavigation(page);
	await expect(header.getByRole("link", { name: "网页版", exact: true })).toBeInViewport({ ratio: 1 });
	await expect(chineseDownload).toBeInViewport({ ratio: 1 });
	await expect(chineseDownload).toHaveAttribute("href", `${downloadRoot}_aarch64.dmg`);
	await expect(language).toBeInViewport({ ratio: 1 });
	await expect(language).toHaveText("");
	await expect(language.locator("svg.lucide-globe")).toHaveAttribute("aria-hidden", "true");
	await language.press("ArrowDown");
	await expect(menu).toBeInViewport({ ratio: 1 });
	await expect(menu.getByRole("menuitem", { name: "中文", exact: true })).toBeVisible();
	await expect(menu.getByRole("menuitem").first()).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(menu).toHaveCount(0);
	await expect(language).toBeFocused();
	await language.press("Enter");
	await menu.getByRole("menuitem", { name: "English", exact: true }).click();
	const englishLanguage = header.getByRole("button", { name: "Language", exact: true });
	await expect(englishLanguage).toBeInViewport({ ratio: 1 });
	await expect(header.getByRole("link", { name: "Web app", exact: true })).toBeInViewport({ ratio: 1 });
	await expectPublicNavigation(page);
	await expect(englishDownload).toBeInViewport({ ratio: 1 });
	await expect(englishDownload).toHaveAttribute("href", `${downloadRoot}_aarch64.dmg`);
	await englishLanguage.click();
	await expect(header.getByRole("menu", { name: "Language", exact: true })).toBeInViewport({ ratio: 1 });
	await page.keyboard.press("Escape");
	await expect(englishDownload).toBeInViewport({ ratio: 1 });
});

test("a restored native shell still starts directly in the app", async ({ page }) => {
	await page.addInitScript(() => {
		Object.assign(window, { __TAURI_INTERNALS__: { invoke: async () => "test-token" } });
	});
	await isolateChat(page);
	await page.goto("/");
	await expect(page).toHaveURL(/\/ai$/);
	await expect(page.locator(".lp")).toHaveCount(0);
});

test("desktop menus show iPhone instructions and keep direct Windows x64 downloads", async ({ page }) => {
	const windows = `${downloadRoot}_x64-setup.exe`;
	await page.route(windows, (route) => route.fulfill({ status: 204 }));
	await page.goto("/");
	await page.getByRole("button", { name: "Download options" }).click();
	await page.getByRole("menuitem", { name: "iOS" }).click();
	const steps = page.locator(".downloads-ios");
	await expect(steps).toBeInViewport();
	await expect(page.locator(".lp-download-main")).toHaveAttribute("href", `${downloadRoot}_aarch64.dmg`);
	await page.getByRole("button", { name: "Other platforms" }).click();
	const request = page.waitForRequest(windows);
	await page.getByRole("menuitem", { name: "Windows" }).click();
	await request;
	await expect(steps).toHaveCount(0);
	await page.getByRole("button", { name: "Other platforms" }).click();
	await page.getByRole("menuitem", { name: "iOS" }).click();
	await expect(steps).toBeInViewport();
	await expect(
		page.locator(".lp-download, #get").locator('a[href="/messages"], a[href="/sign-in"], a[href="/ai"]'),
	).toHaveCount(0);
});
