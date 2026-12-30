import { devices, expect, type Page, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

async function isolateNetwork(page: Page) {
	await page.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		if (url.hostname !== "127.0.0.1" || /^\/(api|v1|files)(\/|$)/.test(url.pathname)) return route.abort();
		return route.continue();
	});
	await page.routeWebSocket("**/*", (socket) => socket.onMessage(() => undefined));
}

function observeChunks(page: Page) {
	const requested: string[] = [];
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		if (path.endsWith(".js")) requested.push(path);
	});
	return requested;
}

const loaded = (requested: string[], chunk: string) => requested.some((path) => path.includes(`/assets/${chunk}-`));

test("public pages and protected redirects defer the application chunks", async ({ page }, testInfo) => {
	await isolateNetwork(page);
	await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "en"));
	const requested = observeChunks(page);
	await page.goto("/");
	await expect(page.locator(".lp-download-main")).toBeVisible();
	for (const chunk of ["app-frame", "models-section", "skills-section", "memory-page"])
		expect(loaded(requested, chunk)).toBe(false);
	await page.screenshot({ path: testInfo.outputPath("landing.png") });
	await page.goto("/sign-in");
	await expect(page.locator("#sign-in-phone")).toBeVisible();
	await page.locator("#sign-in-phone").fill("13800138000");
	await page.getByRole("link", { name: "Terms of service", exact: true }).click();
	await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
	await page.getByRole("button", { name: "Back", exact: true }).click();
	await expect(page.locator("#sign-in-phone")).toHaveValue(/138\s*0013\s*8000/);
	await page.goto("/messages/main");
	await expect(page).toHaveURL(/\/sign-in\?next=/);
	for (const chunk of ["app-frame", "models-section", "skills-section", "memory-page"])
		expect(loaded(requested, chunk)).toBe(false);
});

test("features load on navigation while the chat draft survives", async ({ page }, testInfo) => {
	await isolateNetwork(page);
	const chat = await isolateChat(page, { items: [] });
	const requested = observeChunks(page);
	await page.setViewportSize({ width: 1280, height: 850 });
	await page.goto("/messages/main");
	const draft = page.getByRole("textbox", { name: "和 界面验收 BOT 说…" });
	await draft.fill("保留这条未发送草稿");
	expect(loaded(requested, "app-frame")).toBe(true);
	for (const chunk of ["models-section", "skills-section", "memory-page"]) expect(loaded(requested, chunk)).toBe(false);
	const nav = page.getByRole("navigation", { name: "主导航" });
	await nav.getByRole("button", { name: "设置", exact: true }).click();
	await page.getByRole("button", { name: "模型与服务", exact: true }).click();
	await expect(page.getByRole("button", { name: /^全局默认模型/ })).toBeVisible();
	expect(loaded(requested, "models-section")).toBe(true);
	expect(loaded(requested, "skills-section")).toBe(false);
	await page.screenshot({ path: testInfo.outputPath("models.png") });
	await page.getByRole("button", { name: "我的供应商与设备", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/models\/suppliers$/);
	await expect(page.getByRole("searchbox", { name: "搜索模型或供应商" })).toBeVisible();
	expect(loaded(requested, "skills-section")).toBe(false);
	await page.getByRole("button", { name: "技能", exact: true }).click();
	await expect(page.getByRole("searchbox", { name: "搜索技能" })).toBeVisible();
	expect(loaded(requested, "skills-section")).toBe(true);
	await page.screenshot({ path: testInfo.outputPath("skills.png") });
	await page.getByRole("button", { name: "关闭", exact: true }).click();
	await expect(draft).toHaveValue("保留这条未发送草稿");
	await nav.getByRole("button", { name: "记录", exact: true }).click();
	await expect.poll(() => loaded(requested, "memory-page")).toBe(true);
	await page.screenshot({ path: testInfo.outputPath("memory.png") });
	await nav.getByRole("button", { name: "聊天", exact: true }).click();
	await expect(draft).toHaveValue("保留这条未发送草稿");
	expect(chat.sent).toEqual([]);
});

test("a direct memory entry starts the visible route before the app frame finishes loading", async ({ page }) => {
	await isolateNetwork(page);
	await isolateChat(page, { items: [] });
	const requested = observeChunks(page);
	let releaseFrame = () => {};
	const waitingForFrame = new Promise<void>((resolve) => {
		releaseFrame = resolve;
	});
	await page.route("**/assets/app-frame-*.js", async (route) => {
		await waitingForFrame;
		await route.continue();
	});

	await page.goto("/memory", { waitUntil: "domcontentloaded" });
	try {
		await expect.poll(() => loaded(requested, "app-frame")).toBe(true);
		await expect.poll(() => loaded(requested, "memory-page")).toBe(true);
		for (const chunk of ["tasks-page", "settings-pages", "models-section", "skills-section"])
			expect(loaded(requested, chunk)).toBe(false);
	} finally {
		releaseFrame();
	}
	await expect(page.getByRole("radio", { name: "记录", exact: true })).toBeVisible();
});

test("mobile chat does not warm unrelated tabs during boot", async ({ browser, baseURL }) => {
	const { viewport, userAgent } = devices["iPhone 13"];
	const page = await browser.newPage({
		viewport,
		userAgent,
		isMobile: true,
		hasTouch: true,
		baseURL,
	});
	try {
		await isolateNetwork(page);
		await isolateChat(page, { items: [] });
		const requested = observeChunks(page);
		// Expose the original app's idle prefetch deterministically, without sleeping.
		await page.addInitScript(() => {
			window.requestIdleCallback = (callback) =>
				window.setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 30 }), 0);
		});
		await page.goto("/messages/main");
		await expect(page.getByRole("textbox", { name: "和 界面验收 BOT 说…" })).toBeVisible();
		for (const chunk of ["tasks-page", "memory-page", "settings-pages"]) expect(loaded(requested, chunk)).toBe(false);
		await page.getByRole("button", { name: "持续关注", exact: true }).click();
		await expect.poll(() => loaded(requested, "tasks-page")).toBe(true);
		expect(loaded(requested, "memory-page")).toBe(false);
	} finally {
		await page.close();
	}
});

for (const [tab, width, phone] of [
	["tasks", 1280, false],
	["tasks", 390, false],
	["tasks", 390, true],
] as const) {
	test.describe(`cold /${tab} at ${width} on ${phone ? "phone" : "desktop"}`, () => {
		test.use({
			viewport: { width, height: 844 },
			...(phone ? { userAgent: devices["iPhone 13"].userAgent, isMobile: true, hasTouch: true } : {}),
			serviceWorkers: "block",
		});
		test("the composer stays at the bottom while the page chunk is pending", async ({ page }) => {
			await isolateNetwork(page);
			await isolateChat(page, { items: [] });
			const gate = Promise.withResolvers<void>();
			await page.route(`**/assets/${tab}-page-*.js`, async (route) => {
				await gate.promise;
				await route.continue();
			});
			const dock = page.locator(phone ? "[data-mobile-dock]" : "[data-native-composer]");
			const bottom = () => dock.evaluate((node) => node.getBoundingClientRect().bottom);
			let pendingBottom: number;
			try {
				await page.goto(`/${tab}`, { waitUntil: "domcontentloaded" });
				await expect(dock.locator("textarea.composer-text")).toBeVisible();
				await expect(page.locator("[data-frame-scroll]")).toHaveCount(0);
				pendingBottom = await bottom();
			} finally {
				gate.resolve();
			}
			await expect(page.locator("[data-frame-scroll]").first()).toBeVisible();
			const paneBottom = await dock.evaluate((node) => node.parentElement?.getBoundingClientRect().bottom);
			expect(Math.abs((paneBottom ?? 0) - pendingBottom)).toBeLessThanOrEqual(1); // Allow the pane border.
			expect(pendingBottom).toBeCloseTo(await bottom(), 0);
		});
	});
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
	test.describe(`first tab visit with motion set to ${reducedMotion}`, () => {
		test.use({ reducedMotion, serviceWorkers: "block" });
		test("only ready content fades, once per tab across navigation and reload", async ({ page }) => {
			await isolateChat(page);
			await page.route("**/v1/memory/days**", (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
			await page.route("**/v1/watches", (route) =>
				route.fulfill({ json: { goals: [], schedules: [], connectors: [] } }),
			);
			await page.addInitScript(() => {
				document.addEventListener("animationstart", (event) => {
					if (event.animationName === "yonder-fade-in") {
						sessionStorage.setItem("test-fades", (sessionStorage.getItem("test-fades") ?? "") + location.pathname);
					}
				});
			});
			await page.goto("/ai");
			const nav = page.getByRole("navigation", { name: "主导航" });
			const fades = () => page.evaluate(() => sessionStorage.getItem("test-fades") ?? "");
			const chat = page.getByRole("log");
			await expect(chat).toBeVisible();
			// Main chat and watch list skip fade-in so desktop windows stay readable when animations pause;
			// only the memory feed reveals once per session.
			expect(await fades()).toBe("");
			const feed = page.locator(".record-feed");
			const expected = reducedMotion === "reduce" ? "" : "/memory";
			await nav.getByRole("button", { name: "记录", exact: true }).click();
			await expect(feed).toBeVisible();
			await expect.poll(fades).toBe(expected);
			await feed.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
			for (const [title, content] of [
				["持续关注", page.getByText("自动整理", { exact: true })],
				["聊天", chat],
			] as const) {
				await nav.getByRole("button", { name: title, exact: true }).click();
				await expect(content).toBeVisible();
				await expect.poll(fades).toBe(expected);
			}
			await page.reload();
			await expect(chat).toBeVisible();
			await nav.getByRole("button", { name: "记录", exact: true }).click();
			await expect(feed).toBeVisible();
			await feed.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
			expect(await fades()).toBe(expected);
		});
	});
}
