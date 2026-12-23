import { createDefaultStorage, saveInvite } from "@yonder/ui-data";
import { storeInviteVerification } from "../features/auth/hooks/invite-verification.ts";
import { apiBaseUrl, internalBuild } from "../lib/config.ts";
import { isTauri } from "../lib/keychain.ts";
import { clearTestCache } from "./cache.ts";
import { admin, clearBusinessToken, nativeLocation, rememberGrant } from "./native.ts";

export type Task = { id: string; background: string; action: string; expected: string };
export type State = { generation: string; target: string | null; code?: string; invite?: string; task?: Task };
export type Action = "state" | "login" | "reset" | "logout";

export const generationKey = "yonder.internal.generation";

export function supported() {
	return (
		internalBuild() &&
		(isTauri() ? nativeLocation(location) && apiBaseUrl().startsWith("https://") : location.origin === apiBaseUrl()) &&
		!import.meta.env.DEV &&
		import.meta.env.VITE_YONDER_DEV_AUTOLOGIN !== "1"
	);
}

async function web(action: Action, password?: string, generation?: string): Promise<unknown> {
	const response = await fetch(`/__test/${action}`, {
		credentials: "include",
		mode: "same-origin",
		cache: "no-store",
		redirect: "error",
		signal: AbortSignal.timeout(10000),
		...(action === "state"
			? {}
			: {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(action === "login" ? { password } : action === "reset" ? { generation } : {}),
				}),
	});
	if (response.status === 401) return null;
	if (response.status === 409 && action === "reset") return web("state");
	if (!response.ok) throw new Error("Internal service unavailable");
	return response.json();
}
export async function request(action: Action, password?: string, generation?: string): Promise<State | null> {
	if (!supported()) throw Error("Unsupported internal origin");
	const source = isTauri() ? await admin(action, password, generation) : await web(action, password, generation);
	if (source === null) return null;
	if (!source || typeof source !== "object") throw Error("Invalid internal state");
	const { nativeOrigin, nativeGrant, ...state } = source as State & {
		nativeOrigin?: unknown;
		nativeGrant?: unknown;
		ok?: unknown;
	};
	if (action === "logout") {
		if (state?.ok !== true) throw new Error("Logout not confirmed");
		return null;
	}
	if (
		typeof state?.generation !== "string" ||
		!state.generation ||
		!(state.target === null || (typeof state.target === "string" && /^\+1\d{10}$/.test(state.target))) ||
		(state.code !== undefined && (typeof state.code !== "string" || !/^\d{6}$/.test(state.code))) ||
		(state.invite !== undefined && typeof state.invite !== "string") ||
		(state.task &&
			![state.task.id, state.task.background, state.task.action, state.task.expected].every(
				(value) => typeof value === "string",
			))
	) {
		throw new Error("Invalid internal state");
	}
	if (isTauri()) rememberGrant(state, apiBaseUrl(), nativeOrigin, nativeGrant);
	return state;
}

// Browser profile and tab-scoped verification proofs have separate lifetimes.
export async function prepareSession(state: State | null) {
	if (!supported()) throw new Error("Unsupported internal origin");
	const storage = createDefaultStorage();
	if (!state || localStorage.getItem(generationKey) !== state.generation) {
		if (isTauri()) clearBusinessToken();
		await clearTestCache();
		if (state) localStorage.setItem(generationKey, state.generation);
		else localStorage.removeItem(generationKey);
	}
	if (!state || sessionStorage.getItem(generationKey) !== state.generation) {
		storeInviteVerification(null);
		if (state) sessionStorage.setItem(generationKey, state.generation);
		else sessionStorage.removeItem(generationKey);
	}
	if (state?.invite) saveInvite(storage, state.invite);
}

// A fill always rechecks the active administrator and account before touching the form.
export const activeSession: { refresh?: () => Promise<State | null> } = {};
