import type {
	BillingOrder,
	BillingProduct,
	BillingProvider,
	CheckoutOrder,
	DeviceInfo,
	WechatWebAttempt,
	WechatWebStatus,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

export function commerceEndpoints(client: ApiClient) {
	return {
		wechatMobileConfig: (linking: boolean, signal: AbortSignal) =>
			client.request<{ appId: string | null; linked: boolean }>("/v1/auth/wechat/mobile/config", {
				authenticated: linking,
				signal,
			}),
		startWechatMobile: (linking: boolean, signal: AbortSignal) =>
			client.request<{ state: string; ticket: string; expiresIn: number }>(
				linking ? "/v1/auth/wechat/mobile/link/start" : "/v1/auth/wechat/mobile/start",
				{ body: linking ? {} : { agreeTerms: true }, authenticated: linking, signal },
			),
		finishWechatMobile: (
			body: { ticket: string; state: string; code: string; device?: DeviceInfo },
			linking: boolean,
			signal: AbortSignal,
		) => client.request<WechatWebStatus>("/v1/auth/wechat/mobile/finish", { body, authenticated: linking, signal }),
		wechatWebConfig: (signal: AbortSignal) =>
			client.request<{ enabled: boolean }>("/v1/auth/wechat/web/config", { authenticated: false, signal }),
		startWechatWeb: (linking: boolean, signal: AbortSignal) =>
			linking
				? client.request<WechatWebAttempt>("/v1/auth/wechat/web/link/start", { method: "POST", signal })
				: client.request<WechatWebAttempt>("/v1/auth/wechat/web/start", {
						body: { agreeTerms: true },
						authenticated: false,
						signal,
					}),
		wechatWebStatus: (ticket: string, linking: boolean, device: DeviceInfo | undefined, signal: AbortSignal) =>
			client.request<WechatWebStatus>("/v1/auth/wechat/web/status", {
				body: device ? { ticket, device } : { ticket },
				authenticated: linking,
				signal,
			}),
		billingCatalog: (signal: AbortSignal) =>
			client.request<{ products: BillingProduct[] }>("/v1/billing/catalog", { signal }),
		createBillingOrder: (productId: string, provider: BillingProvider, signal: AbortSignal) =>
			client.request<CheckoutOrder>("/v1/billing/orders", {
				body: { productId, provider },
				idempotencyKey: crypto.randomUUID(),
				signal,
			}),
		billingOrder: (id: string, signal: AbortSignal) =>
			client.request<BillingOrder>(`/v1/billing/orders/${encodeURIComponent(id)}`, { signal }),
	};
}
