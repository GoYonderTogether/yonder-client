export type BillingProvider = "wechat" | "alipay";

export interface BillingProduct {
	id: string;
	title: string;
	amountMinor: number;
	currency: "CNY";
	providers: BillingProvider[];
}

export interface BillingOrder {
	fulfilled?: boolean;
	id: string;
	status: "pending" | "paid" | "expired" | "failed";
	expiresAt: string;
}

export interface CheckoutOrder extends BillingOrder {
	status: "pending";
	action: { type: "qr" | "redirect"; url: string };
}

/** Signed Android SDK launch parameters. Payment is confirmed by the server only. */
export interface WechatAppPayAction {
	type: "wechat-app";
	appId: string;
	partnerId: string;
	prepayId: string;
	packageValue: "Sign=WXPay";
	nonceStr: string;
	timeStamp: string;
	sign: string;
}
