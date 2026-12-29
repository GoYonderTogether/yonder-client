import type { BillingProvider, CheckoutOrder, QuotaResponse, WechatAppPayAction } from "@yonder/protocol";
import { useEffect, useState } from "react";
import { openCommerceUrl, supportsCommerce, trustedCommerceUrl } from "./commerce-url.ts";
import { internalBuild } from "./config.ts";
import { isTauri } from "./keychain.ts";
import { isDesktopExperience } from "./platform.ts";

type Catalog = NonNullable<QuotaResponse["membership"]>;
type Method = { provider?: BillingProvider; wechatApp?: true };
type Checkout = "preview" | "disabled" | "live" | { appId: string } | undefined;
function android() {
	return !internalBuild() && isTauri() && /Android/i.test(navigator.userAgent);
}
async function androidPayId() {
	const { invoke } = await import("@tauri-apps/api/core");
	const id = await invoke<string | null>("plugin:yonder-wechat|pay_app_id");
	return id && /^wx[a-zA-Z0-9]{16}$/.test(id) ? id : undefined;
}
export function useCheckoutMode(catalog: Catalog | undefined): Checkout {
	const probe =
		catalog?.checkout !== "preview" &&
		catalog?.wechatApp === true &&
		catalog.providers?.includes("wechat") &&
		android();
	const [id, setId] = useState<string>();
	useEffect(() => {
		if (!probe) return;
		let active = true;
		void androidPayId().then(
			(id) => {
				if (active) setId(id);
			},
			() => {
				if (active) setId(undefined);
			},
		);
		return () => {
			active = false;
		};
	}, [probe]);
	if (!catalog) return;
	if (catalog.checkout === "preview") return "preview";
	if (probe && id) return { appId: id };
	if (catalog.providers) return pointProviders(catalog.providers).length ? "live" : "disabled";
	return catalog.checkout === "alipay" ? "live" : catalog.checkout;
}

/** WeChat Native is a QR scanned with a second device, never an app or mobile-web redirect. */
export function pointProviders(providers: readonly BillingProvider[], appId?: string) {
	if (!Array.isArray(providers) || internalBuild()) return [];
	if (android()) return providers.filter((p) => p === "wechat" && !!appId);
	if (!supportsCommerce()) return [];
	return [...new Set<BillingProvider>(providers)].filter(
		(p) => p === "alipay" || (p === "wechat" && isDesktopExperience()),
	);
}

export function paymentRequest(method: Method, appId?: string): Method {
	if (method.wechatApp && (!appId || !android() || method.provider !== "wechat")) throw Error("Unsupported checkout");
	return method.provider === "wechat" ? { provider: "wechat", ...(method.wechatApp ? { wechatApp: true } : {}) } : {};
}
export function paymentAction(
	method: Method,
	result: { provider?: BillingProvider; action?: CheckoutOrder["action"] | WechatAppPayAction },
	appId?: string,
) {
	const provider = method.provider ?? "alipay";
	const action = result.action;
	if ((result.provider ?? "alipay") !== provider || !action) return;
	if (method.wechatApp) {
		if (
			!android() ||
			!appId ||
			provider !== "wechat" ||
			action.type !== "wechat-app" ||
			action.appId !== appId ||
			action.packageValue !== "Sign=WXPay"
		)
			return;
		const { partnerId, prepayId, packageValue, nonceStr, timeStamp, sign } = action;
		if (
			![partnerId, prepayId, nonceStr, timeStamp, sign].every(
				(v) => typeof v === "string" && v.length > 0 && v.length <= 1024 && !/\s/.test(v),
			) ||
			!/^\d+$/.test(partnerId) ||
			!/^\d+$/.test(timeStamp)
		)
			return;
		return {
			type: action.type,
			params: { appId, partnerId, prepayId, packageValue, nonceStr, timeStamp, sign },
		} as const;
	}
	if (provider === "wechat" && action.type === "qr" && isDesktopExperience()) {
		const qr = trustedCommerceUrl("wechat-pay", action.url);
		return qr ? ({ type: action.type, url: qr } as const) : undefined;
	}
	if (provider === "alipay" && action.type === "redirect" && supportsCommerce()) {
		const redirect = trustedCommerceUrl("alipay", action.url);
		return redirect ? ({ type: action.type, url: redirect } as const) : undefined;
	}
}
export async function launchPayment(action: NonNullable<ReturnType<typeof paymentAction>>, resumable: boolean) {
	if (action.type === "redirect") return openCommerceUrl(action.url, "alipay", resumable);
	if (action.type === "wechat-app") {
		const { invoke } = await import("@tauri-apps/api/core");
		await invoke<void>("plugin:yonder-wechat|pay", action.params);
	}
}
