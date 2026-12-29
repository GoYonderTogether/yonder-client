import { afterEach, expect, test, vi } from "vitest";
import { openCommerceUrl, trustedCommerceUrl } from "./commerce-url.ts";

afterEach(() => vi.unstubAllGlobals());

const wap =
	"https://openapi.alipay.com/gateway.do?method=alipay.trade.wap.pay&sign=fixture&return_url=https%3A%2F%2Fshop.test%2Fv1%2Fbilling%2Freturn%2Falipay";

function browser(userAgent: string) {
	const shell = { location: { origin: "https://shop.test", assign: vi.fn() }, open: vi.fn() };
	vi.stubGlobal("navigator", { userAgent });
	vi.stubGlobal("window", shell);
	return shell;
}

test.each(["iPhone", "Android"])("resumable %s web checkout avoids popups and preserves the exact signed URL", (ua) => {
	const shell = browser(ua);
	openCommerceUrl(wap, "alipay", true);
	expect(shell.location.assign).toHaveBeenCalledWith(wap);
	expect(shell.open).not.toHaveBeenCalled();
});

test("leave non-resumable, cross-origin and desktop checkouts in their original tabs", () => {
	const mobile = browser("iPhone");
	openCommerceUrl(wap, "alipay");
	openCommerceUrl(wap.replace("shop.test", "different.test"), "alipay", true);
	openCommerceUrl(wap.replace("wap.pay", "page.pay"), "alipay", true);
	expect(mobile.open).toHaveBeenCalledTimes(3);
	expect(mobile.location.assign).not.toHaveBeenCalled();
	const desktop = browser("Macintosh");
	openCommerceUrl(wap, "alipay", true);
	expect(desktop.open).toHaveBeenCalledWith(wap, "_blank", "noopener,noreferrer");
});

test("mobile checkout rejects missing signatures, ambiguous methods, lookalike hosts and native shells", () => {
	const shell = browser("Android");
	for (const url of [
		wap.replace("sign=fixture", ""),
		`${wap}&method=duplicate`,
		`${wap}&sign=duplicate`,
		wap.replace("alipay.com", "alipay.com.test"),
	]) {
		expect(() => openCommerceUrl(url, "alipay", true)).toThrow();
	}
	vi.stubGlobal("window", { ...shell, __TAURI_INTERNALS__: {} });
	expect(() => openCommerceUrl(wap, "alipay", true)).toThrow();
	expect(shell.location.assign).not.toHaveBeenCalled();
	expect(shell.open).not.toHaveBeenCalled();
});

test("authorization, redirect and QR accept only their exact payment or login destination", () => {
	expect(trustedCommerceUrl("wechat-auth", "https://open.weixin.qq.com:443/connect/qrconnect?state=test")).toBe(
		"https://open.weixin.qq.com/connect/qrconnect?state=test",
	);
	const officialAuthorizeUrl = "https://open.weixin.qq.com/connect/qrconnect?state=test#wechat_redirect";
	expect(trustedCommerceUrl("wechat-auth", officialAuthorizeUrl)).toBe(officialAuthorizeUrl);
	expect(trustedCommerceUrl("alipay", "https://openapi.alipay.com/gateway.do?sign=test")).toBeDefined();
	expect(trustedCommerceUrl("wechat-pay", "weixin://wxpay/bizpayurl?pr=test")).toBeDefined();
	for (const url of [
		"https://open.weixin.qq.com.evil.invalid/connect/qrconnect?state=test",
		"https://@open.weixin.qq.com/connect/qrconnect?state=test",
		"https://user@open.weixin.qq.com/connect/qrconnect?state=test",
		"https://open.weixin.qq.com:80/connect/qrconnect?state=test",
		"https://open.weixin.qq.com/connect/qrconnect/other?state=test",
		"https://open.weixin.qq.com/connect/qrconnect?state=test#fragment",
		"https://open.weixin.qq.com/connect/qrconnect?state=test#WECHAT_REDIRECT",
		"https://open.weixin.qq.com/connect/qrconnect?state=test#wechat_redirect_extra",
		"https://open.weixin.qq.com/connect/qrconnect?state=test#",
		"http://open.weixin.qq.com/connect/qrconnect?state=test",
	]) {
		expect(trustedCommerceUrl("wechat-auth", url)).toBeUndefined();
	}
	expect(trustedCommerceUrl("alipay", "https://openapi.alipay.com/redirect?state=test")).toBeUndefined();
	expect(trustedCommerceUrl("wechat-pay", "weixin://dl/business?ticket=test")).toBeUndefined();
});
