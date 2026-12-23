import type { KeychainStorage } from "../lib/keychain.ts";
import type { Action, State } from "./session.ts";

export function nativeLocation(page: Location) {
	const url = new URL(page.href);
	return (
		!url.username &&
		!url.password &&
		((page.protocol === "tauri:" && page.host === "localhost") ||
			((page.protocol === "http:" || page.protocol === "https:") && page.host === "tauri.localhost"))
	);
}

const issues = {
	connection: ["无法连接内测服务，请检查网络后重试。", "Check your network and retry the test service."],
	storage: ["无法访问设备的安全存储，请解锁设备后重试。", "Unlock your device and retry secure storage."],
	rate_limit: ["尝试次数过多，请等一分钟再试。", "Too many attempts. Try again in a minute."],
	access_denied: ["内测入口拒绝了此设备的请求。", "The test service denied this device’s request."],
	gateway: ["内测服务暂时不可用，请稍后重试。", "The test service is temporarily unavailable."],
	invalid_response: ["内测服务返回的授权信息不完整，请重试。", "The test service returned incomplete authorization."],
} as const;
export class NativeAccessError extends Error {
	label(zh: boolean) {
		return issues[this.message as keyof typeof issues][zh ? 0 : 1];
	}
}
export async function admin(action: Action, password?: string, generation?: string) {
	const current = epoch;
	const { invoke } = await import("@tauri-apps/api/core").catch(() => {
		throw Error("Internal service unavailable");
	});
	if (current !== epoch || !nativeLocation(location)) throw Error("Internal service unavailable");
	try {
		return await invoke("internal_admin", {
			action,
			...(action === "login" ? { password } : action === "reset" ? { generation } : {}),
		});
	} catch (error) {
		if (typeof error === "string" && Object.hasOwn(issues, error)) throw new NativeAccessError(error);
		if (error === "conflict" && action === "reset") return invoke("internal_admin", { action: "state" });
		throw Error("Internal service unavailable");
	}
}

// Business credentials never share production iOS groups or desktop keychain entries.
// Reject late writes from a previous user even when the old window is still closing.
const businessKey = "yonder.internal.refresh";
let epoch = 0;
export function clearBusinessToken() {
	epoch++;
	localStorage.removeItem(businessKey);
}
export function businessStorage(): KeychainStorage {
	const current = epoch;
	return {
		ready: Promise.resolve(),
		get: () => (current === epoch ? localStorage.getItem(businessKey) : null),
		set(value) {
			if (current !== epoch) return;
			if (value === null) localStorage.removeItem(businessKey);
			else localStorage.setItem(businessKey, value);
		},
	};
}

// Keep this capability out of UI state, serialized caches, credentials, URLs and logs.
const grants = new WeakMap<State, string>();
export function rememberGrant(state: State, origin: string, source: unknown, grant: unknown) {
	if (origin !== source || typeof grant !== "string" || !/^[a-f0-9]{64}$/.test(grant))
		throw Error("Invalid native authority");
	grants.set(state, grant);
}

function allowed(path: string) {
	return (
		(/^\/(v1|files)\//.test(path) || path.startsWith("/__test/updates/")) &&
		!/^\/v1\/dev(?:\/|$)/.test(path) &&
		!/%(2f|5c|00)/i.test(path)
	);
}

// Isolated shell only. The shared API client, media cache, voice and realtime
// all use webview transports. Do not add grant handling to their public bundles.
export function installTransport(origin: string, refresh: () => Promise<unknown>) {
	const fetchOriginal = globalThis.fetch.bind(globalThis);
	const Socket = globalThis.WebSocket;
	const sockets = new Set<WebSocket>();
	let token: string | undefined;
	let lifetime = new AbortController();
	globalThis.fetch = async (input, init) => {
		const request = input instanceof Request ? input : null;
		const value = request?.url ?? String(input);
		const url = new URL(value, /^\/(v1|files)\//.test(value) ? origin : location.href);
		if (url.origin !== origin || url.protocol !== "https:" || url.username || url.password || !allowed(url.pathname)) {
			if (url.origin === origin) throw Error("Unsupported native route");
			return fetchOriginal(input, init);
		}
		if (!token) throw Error("Internal authorization required");
		const headers = new Headers(init?.headers ?? request?.headers);
		headers.set("X-Yonder-Test-Grant", token);
		const signal = init?.signal ?? request?.signal;
		const active = lifetime.signal;
		const response = await fetchOriginal(request ?? url.href, {
			...init,
			headers,
			mode: "cors",
			credentials: "omit",
			cache: "no-store",
			redirect: "error",
			referrerPolicy: "no-referrer",
			signal: signal && AbortSignal.any ? AbortSignal.any([active, signal]) : (signal ?? active),
		});
		active.throwIfAborted();
		if (response.status === 401) {
			const reason = await response
				.clone()
				.json()
				.catch(() => null);
			if (reason?.error?.code === "native_grant_invalid") {
				await refresh();
				// Never retry an operation or turn this into a business-token rejection.
				throw Error("Internal authorization changed");
			}
		}
		return response;
	};
	globalThis.WebSocket = class extends Socket {
		constructor(input: string | URL, protocols?: string | string[]) {
			const url = new URL(input);
			if (
				!token ||
				protocols !== undefined ||
				url.username ||
				url.password ||
				url.origin !== origin.replace(/^https:/, "wss:") ||
				!["/v1/realtime", "/v1/audio/transcriptions/realtime"].includes(url.pathname)
			)
				throw Error("Unsupported native socket");
			super(url.href, ["yonder-test", `yonder-test.${token}`]);
			sockets.add(this);
			this.addEventListener("close", () => sockets.delete(this), { once: true });
		}
	};
	return {
		update(state: State) {
			const grant = grants.get(state);
			if (!grant) throw Error("Internal authorization required");
			token = grant;
		},
		stop() {
			token = undefined;
			epoch++;
			lifetime.abort();
			lifetime = new AbortController();
			for (const socket of sockets) socket.close();
			sockets.clear();
		},
	};
}
