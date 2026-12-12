import type { WatchesResponse } from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

/** The watch tab's own read: connectors, recurring plans and goals in one call (SPEC §3.1). */
export function watchEndpoints(client: ApiClient) {
	return {
		watches(signal?: AbortSignal): Promise<WatchesResponse> {
			return client.request("/v1/watches", signal ? { signal } : {});
		},
	};
}
