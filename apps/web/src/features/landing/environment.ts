import type { Storage } from "@yonder/ui-data";

export type LandingStorage = Pick<Storage, "get" | "set" | "remove">;

export type DownloadPlatform = "macos" | "windows" | "android" | "ios" | "web";
export type EmbeddedApp = "wechat" | "qq" | "weibo" | "dingtalk" | "feishu" | "lark" | "alipay";
export type Environment =
	| { type: "unsupported-windows" }
	| { type: "in-app"; app: EmbeddedApp }
	| { type: "browser"; platform: DownloadPlatform };

/** The first match wins, including the iPad's desktop-style user agent. */
export function detectEnvironment(userAgent: string, maxTouchPoints: number): Environment {
	if (/MicroMessenger/i.test(userAgent)) return { type: "in-app", app: "wechat" };
	if (/QQ\//i.test(userAgent)) return { type: "in-app", app: "qq" };
	if (/Weibo/i.test(userAgent)) return { type: "in-app", app: "weibo" };
	if (/DingTalk/i.test(userAgent)) return { type: "in-app", app: "dingtalk" };
	if (/AlipayClient/i.test(userAgent)) return { type: "in-app", app: "alipay" };
	if (/Lark/i.test(userAgent)) return { type: "in-app", app: "lark" };
	if (/Feishu/i.test(userAgent)) return { type: "in-app", app: "feishu" };
	if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)) {
		return { type: "browser", platform: "ios" };
	}
	if (/Android/i.test(userAgent)) return { type: "browser", platform: "android" };
	if (/Macintosh/i.test(userAgent)) return { type: "browser", platform: "macos" };
	if (/Windows NT [0-9]\b/i.test(userAgent)) return { type: "unsupported-windows" };
	if (/Windows NT/i.test(userAgent)) return { type: "browser", platform: "windows" };
	return { type: "browser", platform: "web" };
}
