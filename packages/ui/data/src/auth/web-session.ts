import { ApiClient } from "@yonder/api-client";
import type { Storage } from "../storage/index.ts";
import { createMemoryTokenStore } from "./token-store.ts";

export const WEB_SESSION_EXPIRY = "session-expiry";
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

/** Refresh the browser cookie using the same cross-tab lock as the application. */
export function createWebSessionProbe(baseUrl: string, appVersion: string, storage: Pick<Storage, "get" | "set">) {
	const client = new ApiClient({ baseUrl, appVersion, clientKind: "web", tokens: createMemoryTokenStore() });
	return async () => {
		try {
			const signedIn = await client.refreshSession({ throwOnUnavailable: true });
			storage.set(WEB_SESSION_EXPIRY, signedIn ? String(Date.now() + SESSION_LIFETIME_MS) : "0");
			return signedIn;
		} catch {
			return Number(storage.get(WEB_SESSION_EXPIRY)) > Date.now();
		}
	};
}
