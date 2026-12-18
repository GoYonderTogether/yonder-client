import type {
	ConnectMailAccountRequest,
	MailAccountListResponse,
	MailAccountView,
	MailAuthAttemptView,
	MailProviderCatalogResponse,
	StartMailOAuthRequest,
	StartMailOAuthResponse,
	UpdateMailAccountRequest,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

function unwrapAttempt(response: MailAuthAttemptView | { attempt: MailAuthAttemptView }): MailAuthAttemptView {
	return "attempt" in response ? response.attempt : response;
}

/** Unified mail connectors: cloud providers, multi-account bindings, and OAuth attempts. */
export function mailEndpoints(client: ApiClient) {
	return {
		mailProviders(): Promise<MailProviderCatalogResponse> {
			return client.request("/v1/mail/providers");
		},
		mailAccounts(): Promise<MailAccountListResponse> {
			return client.request("/v1/mail/accounts");
		},
		connectMailAccount(body: ConnectMailAccountRequest): Promise<MailAccountView> {
			return client.request("/v1/mail/accounts", { body });
		},
		updateMailAccount(id: string, body: UpdateMailAccountRequest): Promise<MailAccountView> {
			return client.request(`/v1/mail/accounts/${encodeURIComponent(id)}`, { method: "PATCH", body });
		},
		verifyMailAccount(id: string): Promise<MailAccountView> {
			return client.request(`/v1/mail/accounts/${encodeURIComponent(id)}/verify`, { method: "POST" });
		},
		deleteMailAccount(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/mail/accounts/${encodeURIComponent(id)}`, { method: "DELETE" });
		},
		startMailOAuth(body: StartMailOAuthRequest): Promise<StartMailOAuthResponse> {
			return client.request("/v1/mail/oauth/start", { body });
		},
		async mailOAuthAttempt(id: string): Promise<MailAuthAttemptView> {
			const response = await client.request<MailAuthAttemptView | { attempt: MailAuthAttemptView }>(
				`/v1/mail/oauth/attempts/${encodeURIComponent(id)}`,
			);
			return unwrapAttempt(response);
		},
		async cancelMailOAuthAttempt(id: string): Promise<MailAuthAttemptView> {
			const response = await client.request<MailAuthAttemptView | { attempt: MailAuthAttemptView }>(
				`/v1/mail/oauth/attempts/${encodeURIComponent(id)}/cancel`,
				{ method: "POST" },
			);
			return unwrapAttempt(response);
		},
	};
}
