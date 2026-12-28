import { expect, type Page, test } from "@playwright/test";
import type { ConnectorDefinition, DeviceSummary } from "@yonder/protocol";
import { isolateChat } from "./chat-fixture.ts";

const connectLabel = "连接其他设备";
const deviceGuide = "在要连接的设备上安装 Yonder，并登录同一账号。";
const iPhone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const android = "Mozilla/5.0 (Linux; Android 15; Pixel 9)";
const macOS = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const catalog: ConnectorDefinition[] = [
	{
		id: "local-files",
		name: "local-files",
		description: "local-files",
		kind: "device",
		platforms: ["windows", "linux"],
	},
	{
		id: "computer-control",
		name: "computer-control",
		description: "computer-control",
		kind: "device",
		platforms: ["windows"],
	},
];

async function isolate(page: Page, platform: DeviceSummary["platform"]) {
	await isolateChat(page, { items: [] });
	const items: DeviceSummary[] = [
		{
			id: "fixture-device",
			name: "测试设备",
			platform,
			current: true,
			status: "online",
			lastSeenAt: "2026-11-19T00:00:00Z",
			appVersion: "0.3.0",
		},
	];
	await page.route("**/v1/devices", (route) => route.fulfill({ json: { items } }));
	await page.route(
		(url) => url.pathname === "/v1/connectors/catalog",
		(route) => route.fulfill({ json: { items: catalog } }),
	);
}

async function mockNative(page: Page, userAgent: string, failure: "open" | null = null) {
	await page.addInitScript(
		({ userAgent, failure }) => {
			const calls: { action: string; url: string }[] = [];
			Object.defineProperty(navigator, "userAgent", { value: userAgent });
			localStorage.setItem("dev.yonder.desktop.refresh-token", "isolated-device-download");
			Object.assign(window, {
				deviceDownloadCalls: calls,
				__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
				__TAURI_INTERNALS__: {
					metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
					transformCallback: () => 1,
					unregisterCallback() {},
					invoke: async (command: string, args: { url: string }) => {
						if (command === "get_desktop_refresh_token") return "isolated-device-download";
						if (!command.startsWith("plugin:yonder-device-download|")) return null;
						const action = command.split("|")[1] ?? "";
						calls.push({ action, url: args.url });
						if (action === failure && calls.filter((call) => call.action === action).length === 1) {
							throw new Error("Fixture native action failed");
						}
						return null;
					},
				},
			});
		},
		{ userAgent, failure },
	);
	return () => page.evaluate(() => (window as unknown as { deviceDownloadCalls: unknown[] }).deviceDownloadCalls);
}

test.use({ userAgent: macOS });

test("desktop web opens the settings download subpage and Back returns to device management", async ({
	page,
}, info) => {
	await isolate(page, "web");
	await page.goto("/me/devices");
	await page.getByRole("button", { name: connectLabel }).click();
	await expect(page).toHaveURL(/\/me\/devices\/connect$/);
	await expect(page.getByRole("heading", { name: connectLabel })).toBeVisible();
	await expect(page.getByText(deviceGuide)).toBeVisible();
	await expect(page.getByRole("link", { name: /^下载 .* 版$/ }).first()).toHaveAccessibleName("下载 Windows 版");
	await expect(page.getByRole("link", { name: "下载 Android 版" })).toBeVisible();
	await expect(page.getByRole("button", { name: "同系统的另一台设备" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "复制下载链接" })).toBeVisible();
	await expect(page.getByText("支持连接器")).toHaveCount(0);
	expect(page.context().pages()).toHaveLength(1);
	const installer = page.getByRole("link", { name: "下载 macOS 版" });
	await expect(installer).toHaveAttribute(
		"href",
		/^https:\/\/dl\.zethai\.cn\/desktop\/([\d.]+)\/Yonder_\1_aarch64\.dmg$/,
	);
	// Keep the installer request local to the test.
	await page
		.context()
		.route("https://dl.zethai.cn/desktop/**/*.dmg", (route) =>
			route.fulfill({ headers: { "content-disposition": "attachment; filename=yonder.dmg" }, body: "fixture" }),
		);
	const [download] = await Promise.all([page.waitForEvent("download"), installer.click()]);
	expect(download.url()).toBe(await installer.getAttribute("href"));
	expect(download.suggestedFilename()).toBe("yonder.dmg");
	await expect(page).toHaveURL(/\/me\/devices\/connect$/);
	await page.screenshot({ path: info.outputPath("web-all-downloads.png") });
	await page.goBack();
	await expect(page).toHaveURL(/\/me\/devices$/);
	await expect(page.getByRole("button", { name: connectLabel })).toBeVisible();
});

test("copy only shares the official download page and supported systems, with manual fallback", async ({ page }) => {
	await isolate(page, "web");
	await page.addInitScript(() => {
		const writes: string[] = [];
		Object.assign(window, { downloadWrites: writes });
		Object.defineProperty(navigator, "clipboard", {
			value: {
				writeText: async (text: string) => {
					writes.push(text);
					if (writes.length > 1) throw new Error("Clipboard unavailable");
				},
			},
		});
		document.execCommand = () => false;
	});
	await page.goto("/me/connectors/connect?platform=windows&platform=linux&platform=windows&unrelated=discard#private");
	const copy = page.getByRole("button", { name: "复制下载链接" });
	const url = "https://yonderbot.net/download?connect-device=1&platform=windows";
	await copy.click();
	await expect(page.getByText("已复制，请在另一台设备上打开链接。")).toBeVisible();
	expect(await page.evaluate(() => Reflect.get(window, "downloadWrites"))).toEqual([url]);
	await copy.click();
	await expect(page.getByRole("textbox", { name: /复制失败/ })).toHaveValue(url);
	await expect(page.getByText("已复制，请在另一台设备上打开链接。")).toHaveCount(0);
	await expect(page.getByRole("link", { name: "下载 Windows 版" })).toBeVisible();
	await expect(page.getByRole("link", { name: /下载 (macOS|Android) 版|TestFlight/ })).toHaveCount(0);
});

test("logged-in native systems are grouped even when the current device is a browser", async ({ page }) => {
	await isolate(page, "web");
	await page.route("**/v1/devices", (route) =>
		route.fulfill({
			json: {
				items: [
					{
						id: "browser",
						name: "Browser",
						current: true,
						status: "online",
						platform: "web",
						lastSeenAt: "2026-11-19T00:00:00Z",
						appVersion: "0.3.0",
					},
					{
						id: "pc",
						name: "PC",
						current: false,
						status: "offline",
						platform: "windows",
						lastSeenAt: "2026-11-19T00:00:00Z",
						appVersion: "0.3.0",
					},
				],
			},
		}),
	);
	await page.goto("/me/devices/connect");
	const same = page.getByRole("button", { name: "同系统的另一台设备" });
	await expect(same).toBeVisible();
	await expect(page.getByRole("link", { name: "下载 macOS 版" })).toBeVisible();
	const pc = page.getByRole("link", { name: "下载 Windows 版" });
	await expect(pc).toHaveCount(0);
	await same.click();
	await expect(pc).toBeVisible();
});

test("native copy keeps a sole compatible installed system visible", async ({ page }) => {
	await isolate(page, "macos");
	const calls = await mockNative(page, macOS);
	await page.goto("/me/connectors/connect?platform=macos");
	await expect(page.getByRole("button", { name: "下载 macOS 版" })).toBeVisible();
	await expect(page.getByRole("button", { name: "同系统的另一台设备" })).toHaveCount(0);
	await page.getByRole("button", { name: "复制下载链接" }).click();
	await expect
		.poll(calls)
		.toEqual([{ action: "copy", url: "https://yonderbot.net/download?connect-device=1&platform=macos" }]);
	await page.goto("/me/devices/connect");
	await page.getByRole("button", { name: "复制下载链接" }).click();
	await expect.poll(calls).toEqual([{ action: "copy", url: "https://yonderbot.net/download?connect-device=1" }]);
	await page.goto("/me/connectors/connect?platform=linux");
	await expect(page.getByText("暂未提供", { exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: /复制下载链接|^下载/ })).toHaveCount(0);
});

test("Web opens each TestFlight step and keeps the original settings tab", async ({ page }, info) => {
	await isolate(page, "web");
	await page.addInitScript((ua) => Object.defineProperty(navigator, "userAgent", { value: ua }), iPhone);
	const iosUrl = "https://testflight.apple.com/join/8C5Y9KHQ";
	const context = page.context();
	await context.route(iosUrl, (route) => route.fulfill({ body: "TestFlight" }));
	await page.goto("/me/devices/connect");
	await expect(page.getByRole("link", { name: "加入 Yonder 内测" })).toHaveAttribute("href", iosUrl);
	const store = "https://apps.apple.com/app/testflight/id899247664";
	await context.route(store, (route) => route.fulfill({ body: "App Store" }));
	for (const url of [store, iosUrl]) {
		const link = page.locator(`.downloads-ios a[href="${url}"]`);
		const [popup] = await Promise.all([context.waitForEvent("page"), link.click()]);
		await expect(popup).toHaveURL(url);
		await popup.close();
	}
	await expect(page).toHaveURL(/\/me\/devices\/connect$/);
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("web-testflight.png") });
	await expect(page.getByRole("link", { name: /^(体验网页版|打开网页版|网页版|Web app)$/ })).toHaveCount(0);
	expect(context.pages()).toHaveLength(1);
});

test("a copied Windows link opens the installer without an account on its target system", async ({ page }) => {
	await page.addInitScript((ua) => Object.defineProperty(navigator, "userAgent", { value: ua }), windows);
	const requests: string[] = [];
	await page.route("**/v1/**", (route) => {
		requests.push(route.request().url());
		return route.abort();
	});
	await page.route("https://dl.zethai.cn/**", (route) => {
		requests.push(route.request().url());
		return route.fulfill({ status: 204 });
	});
	await page.goto("/download?connect-device=1&platform=windows", { waitUntil: "networkidle" });
	await expect(page).toHaveURL("/?connect-device=1&platform=windows#get");
	expect(requests).toEqual([expect.stringMatching(/^https:\/\/dl\.zethai\.cn\/desktop\/.*_x64-setup\.exe$/)]);
});

test("legacy connector download uses the homepage without a session or incompatible installer", async ({ page }) => {
	const requests: string[] = [];
	await page.route("**/v1/**", (route) => {
		requests.push(route.request().url());
		return route.abort();
	});
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "zh-CN"));
	await page.route("https://dl.zethai.cn/**", (route) => {
		requests.push(route.request().url());
		return route.abort();
	});
	await page.goto("/download/?connect-device=1&platform=windows&unrelated=discard", { waitUntil: "networkidle" });
	await expect(page).toHaveURL("/?connect-device=1&platform=windows#get");
	await expect(page.locator('.lp-nav a[href="/ai"]')).toHaveCount(0);
	await expect(page.locator("#get")).toBeInViewport();
	await expect(page.getByText(deviceGuide)).toBeVisible();
	await expect(page.locator("#get").getByRole("link", { name: "下载 Windows 版" })).toHaveAttribute(
		"href",
		/_x64-setup\.exe$/,
	);
	expect(requests).toEqual([]);
});

test("native /download opens once and a failed handoff can be retried without leaving the app", async ({ page }) => {
	await isolate(page, "windows");
	const calls = await mockNative(page, windows, "open");
	await page.route("https://dl.zethai.cn/**", (route) => route.abort());
	await page.goto("/download");
	await expect(page).toHaveURL(/\/#get$/);
	await expect(page.locator('.lp-nav a[href="/ai"]')).toHaveCount(0);
	const get = page.locator("#get");
	await expect(get.getByRole("alert")).toBeVisible();
	const handoff = {
		action: "open",
		url: expect.stringMatching(/^https:\/\/dl\.zethai\.cn\/desktop\/.*_x64-setup\.exe$/),
	};
	expect(await calls()).toEqual([handoff]);
	await get.getByRole("button", { name: "下载 Windows 版" }).click();
	await expect.poll(calls).toEqual([handoff, handoff]);
	await expect(get.getByRole("alert")).toHaveCount(0);
	const links = page.locator('a[href$="_x64-setup.exe"]');
	await expect(links).toHaveCount(3);
	for (const link of await links.all()) await link.click();
	await expect.poll(calls).toEqual(Array(5).fill(handoff));
	await expect(page).toHaveURL(/\/#get$/);
});

test.describe("mobile web", () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: iPhone });

	test("task sources return through the connector directory after managing devices", async ({ page }) => {
		await isolate(page, "web");
		await page.goto("/tasks");
		await page.getByRole("button", { name: "管理连接器" }).click();
		await page.locator("[data-connector-directory]").getByRole("button", { name: "设备应用权限", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
		await expect(page.getByRole("heading", { name: "设备应用权限" })).toBeVisible();
		const back = page.getByRole("button", { name: "返回", exact: true });
		await back.click();
		await expect(page).toHaveURL(/\/me\/connectors$/);
		await expect(page.getByRole("searchbox", { name: "搜索连接器" })).toBeVisible();
		await back.click();
		await expect(page).toHaveURL(/\/tasks$/);
		await expect(page.getByRole("button", { name: "管理连接器" })).toBeVisible();
	});

	test("connector subpage keeps supported platforms first after reload and returns to connectors", async ({
		page,
	}, info) => {
		await isolate(page, "web");
		await page.goto("/me/connectors");
		await page.getByRole("searchbox", { name: "搜索连接器" }).fill("电脑文件");
		await page.getByRole("button", { name: "电脑文件" }).click();
		const panel = page.getByRole("dialog", { name: "电脑文件" });
		await expect(panel).toBeVisible();
		await panel.getByRole("button", { name: new RegExp(connectLabel) }).click();
		await expect(page).toHaveURL(/\/me\/connectors\/connect\?platform=windows$/);
		await page.reload();
		await expect(page.getByText(deviceGuide)).toBeVisible();
		await expect(page.getByRole("link", { name: "下载 Windows 版" })).toHaveAttribute("href", /_x64-setup\.exe$/);
		await expect(page.getByRole("link", { name: /^下载/ })).toHaveCount(1);
		await expect(page.getByText(/支持连接器/)).toHaveCount(1);
		await page.screenshot({ path: info.outputPath("web-connector-downloads.png"), animations: "disabled" });
		await page.getByRole("button", { name: "返回", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/connectors$/);
		await expect(page.getByRole("searchbox", { name: "搜索连接器" })).toBeVisible();
		await page.locator("[data-connector-directory]").getByRole("button", { name: "设备应用权限", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
		await expect(page.getByRole("listitem").getByRole("button", { name: new RegExp(connectLabel) })).toBeVisible();
		await page.getByRole("button", { name: "返回", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/connectors$/);
	});
});

for (const [label, platform, userAgent, path, target, suffix] of [
	["macOS", "macos", macOS, "/me/devices", "macOS", "_aarch64.dmg"],
	["Windows", "windows", windows, "/me/devices", "Windows", "_x64-setup.exe"],
	["Android", "android", android, "/me/devices", "Android", "/android/yonder-android.apk"],
	["iOS", "ios", iPhone, "/me/devices", "iOS", "/join/8C5Y9KHQ"],
	["connector", "macos", macOS, "/me/connectors", "Windows", "_x64-setup.exe"],
] as const) {
	test(`simulated ${label} opens the selected installer in the system browser`, async ({ page }, info) => {
		const failure = platform === "windows";
		await isolate(page, platform);
		const calls = await mockNative(page, userAgent, failure ? "open" : null);
		await page.goto(path);
		if (label === "connector") {
			await page
				.locator("[data-connector-directory]")
				.getByRole("button", { name: "设备应用权限", exact: true })
				.click();
			await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
		}
		await (label === "connector" ? page.getByRole("listitem") : page)
			.getByRole("button", { name: new RegExp(connectLabel) })
			.first()
			.click();
		await expect(page).toHaveURL(new RegExp(`${path}/connect`));
		await expect(page.getByText(deviceGuide)).toBeVisible();
		await expect(page.getByRole("dialog", { name: /连接其他设备|在浏览器中打开/ })).toHaveCount(0);
		if (label !== "connector") {
			const same = page.getByRole("button", { name: "同系统的另一台设备" });
			await expect(same).toHaveAttribute("aria-expanded", "false");
			await expect(
				page.getByRole("button", { name: platform === "ios" ? "下载 TestFlight" : `下载 ${target} 版` }),
			).toHaveCount(0);
			await expect(
				page.getByRole("button", { name: platform === "windows" ? "下载 macOS 版" : "下载 Windows 版" }),
			).toBeVisible();
			await same.click();
		}
		if (platform === "ios") {
			expect(await calls()).toEqual([]);
			await page.getByRole("button", { name: "下载 TestFlight" }).click();
			await page.getByRole("button", { name: "加入 Yonder 内测" }).click();
			await expect.poll(calls).toEqual([
				{ action: "open", url: "https://apps.apple.com/app/testflight/id899247664" },
				{ action: "open", url: `https://testflight.apple.com${suffix}` },
			]);
			await page.screenshot({ path: info.outputPath("iOS-device-downloads.png") });
			return;
		}
		const action = page.getByRole("button", { name: `下载 ${target} 版` });
		await expect(action).toBeVisible();
		expect(await calls()).toEqual([]);
		await action.click();
		if (failure) {
			await expect(page.getByRole("alert")).toBeVisible();
			await action.click();
			await expect(page.getByRole("alert")).toHaveCount(0);
		}
		await expect.poll(calls).toHaveLength(failure ? 2 : 1);
		for (const call of (await calls()) as { action: string; url: string }[]) {
			expect(call.action).toBe("open");
			expect(call.url.endsWith(suffix)).toBeTruthy();
		}
		await page.screenshot({ path: info.outputPath(`${label}-device-downloads.png`) });
	});
}
