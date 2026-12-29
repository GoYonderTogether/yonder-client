import type { CreateShareLinkInput, PublicShareLink, ShareLinkList } from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

export function linkEndpoints(client: ApiClient) {
	return {
		createShareLink(body: CreateShareLinkInput): Promise<PublicShareLink> {
			return client.request("/v1/links", { body });
		},
		readShareLink(code: string): Promise<PublicShareLink> {
			return client.request(`/v1/links/${encodeURIComponent(code)}`, { authenticated: false });
		},
		listShareLinks(): Promise<ShareLinkList> {
			return client.request("/v1/links");
		},
		revokeShareLink(code: string): Promise<{ ok: true }> {
			return client.request(`/v1/links/${encodeURIComponent(code)}`, { method: "DELETE" });
		},
	};
}
