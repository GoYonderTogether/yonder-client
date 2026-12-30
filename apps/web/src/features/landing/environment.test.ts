import { describe, expect, test, vi } from "vitest";
import { createDownloadCatalog, resolveDownload } from "./downloads.ts";
import { detectEnvironment } from "./environment.ts";

describe("detectEnvironment", () => {
	test.each([
		["WeChat on iOS", "Mozilla/5.0 (iPhone) MicroMessenger/8.0", 5, { type: "in-app", app: "wechat" }],
		["WeChat on Android", "Mozilla/5.0 (Linux; Android 14) MicroMessenger/8.0", 5, { type: "in-app", app: "wechat" }],
		["WeChat before other apps", "iPhone QQ/9.0 MicroMessenger/8.0", 5, { type: "in-app", app: "wechat" }],
		["QQ", "Mozilla/5.0 (iPhone) QQ/9.0", 5, { type: "in-app", app: "qq" }],
		["Weibo", "Mozilla/5.0 (Android) Weibo", 5, { type: "in-app", app: "weibo" }],
		["DingTalk", "Mozilla/5.0 (iPhone) DingTalk", 5, { type: "in-app", app: "dingtalk" }],
		["Feishu", "Mozilla/5.0 (iPhone) Feishu", 5, { type: "in-app", app: "feishu" }],
		["Lark", "Mozilla/5.0 (Android) Lark", 5, { type: "in-app", app: "lark" }],
		["Alipay", "Mozilla/5.0 (iPhone) AlipayClient", 5, { type: "in-app", app: "alipay" }],
		["iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", 5, { type: "browser", platform: "ios" }],
		["iPad", "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)", 5, { type: "browser", platform: "ios" }],
		["iPod", "Mozilla/5.0 (iPod touch)", 5, { type: "browser", platform: "ios" }],
		[
			"iPad pretending to be Mac",
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)",
			5,
			{ type: "browser", platform: "ios" },
		],
		["Android", "Mozilla/5.0 (Linux; Android 14)", 5, { type: "browser", platform: "android" }],
		["macOS", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0, { type: "browser", platform: "macos" }],
		["Windows 7", "Mozilla/5.0 (Windows NT 6.1; Win64; x64)", 0, { type: "unsupported-windows" }],
		["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0, { type: "browser", platform: "windows" }],
		["Linux", "Mozilla/5.0 (X11; Linux x86_64)", 0, { type: "browser", platform: "web" }],
		["empty", "", 0, { type: "browser", platform: "web" }],
	])("%s", (_name, ua, touches, expected) => {
		expect(detectEnvironment(ua, touches)).toEqual(expected);
	});
});

describe("resolveDownload", () => {
	test.each(["5.1", "6.1", "6.2", "6.3"])("never offers the installer on Windows NT %s", (version) => {
		vi.stubGlobal("navigator", { userAgent: `Windows NT ${version}; Win64; x64`, maxTouchPoints: 0 });
		try {
			const { href, catalog, recommended } = resolveDownload("1");
			expect(href).toBe("#get");
			expect(recommended).toBeNull();
			expect(catalog.windows.url).toBeNull();
			expect(catalog.android.url).toBeTruthy();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	test.each([
		["Macintosh", 0, "_aarch64.dmg"],
		["Windows NT 10.0; Win64; x64", 0, "_x64-setup.exe"],
		["Android 14", 5, "yonder-android.apk"],
		["iPhone", 5, "#get"],
		["Macintosh", 5, "#get"],
		["Linux", 0, "#get"],
		["Android MicroMessenger/8.0", 5, "#get"],
	])("resolves %s with %d touches", (userAgent, maxTouchPoints, ending) => {
		vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
		try {
			const { href, recommended } = resolveDownload("1", "https://testflight.apple.com/join/8C5Y9KHQ");
			expect(href.endsWith(ending)).toBe(true);
			if (recommended?.platform === "ios") {
				expect(recommended.url).toBe("/download?platform=ios");
				expect(resolveDownload("1", "https://example.com/ios").href).toBe("https://example.com/ios");
			} else expect(recommended?.url ?? "#get").toBe(href);
			if (recommended?.platform === "macos") {
				expect(resolveDownload("1", undefined, ["windows"]).href).toBe("#get");
				expect(resolveDownload("1", undefined, ["macos", "windows"]).href).toBe(href);
			}
			if (recommended?.platform === "ios") expect(resolveDownload("1").recommended).toBeNull();
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe("download catalog", () => {
	test("uses the build version, the stable Android APK, and the configured iOS link", () => {
		const catalog = createDownloadCatalog("0.3.26111401");
		expect(catalog.macos.url).toBe("https://dl.zethai.cn/desktop/0.3.26111401/Yonder_0.3.26111401_aarch64.dmg");
		expect(catalog.windows.url).toBe("https://dl.zethai.cn/desktop/0.3.26111401/Yonder_0.3.26111401_x64-setup.exe");
		expect(catalog.android.url).toBe("https://dl.zethai.cn/android/yonder-android.apk");
		expect(catalog.ios.url).toBeNull();
		expect(catalog.web.url).toBeNull();
		const configured = createDownloadCatalog("1", { iosUrl: " " });
		expect(configured.ios.url).toBeNull();
		expect(createDownloadCatalog("1", { iosUrl: " https://example.com/ios " }).ios.url).toBe("https://example.com/ios");
	});
});
