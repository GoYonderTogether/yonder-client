import type { BillingProvider, CheckoutOrder } from "@yonder/protocol";
import { trustedCommerceUrl } from "./commerce-url.ts";
import { isDesktopExperience } from "./platform.ts";

/** WeChat Native is a QR scanned with a second device, never an app or mobile-web redirect. */
export function pointProviders(providers: readonly BillingProvider[]) {
	if (!Array.isArray(providers)) return [];
	return [...new Set<BillingProvider>(providers)].filter(
		(p) => p === "alipay" || (p === "wechat" && isDesktopExperience()),
	);
}

export function paymentAction(
	provider: BillingProvider = "alipay",
	result: { provider?: BillingProvider; action?: CheckoutOrder["action"] },
) {
	if ((result.provider ?? "alipay") !== provider || !result.action) return;
	const { type, url } = result.action;
	if (provider === "wechat" && type === "qr" && isDesktopExperience()) {
		const qr = trustedCommerceUrl("wechat-pay", url);
		return qr ? ({ type, url: qr } as const) : undefined;
	}
	if (provider === "alipay" && type === "redirect") {
		const redirect = trustedCommerceUrl("alipay", url);
		return redirect ? ({ type, url: redirect } as const) : undefined;
	}
}
