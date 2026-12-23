// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://tauri.localhost/sign-in"}
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createKeychainStorage } from "../lib/keychain.ts";
import { installTransport, nativeLocation } from "./native.ts";
import { prepareSession, request } from "./session.ts";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const origin = "https://isolated.example.test";
const state = { generation: "g1", target: null, nativeGrant: "a".repeat(64), nativeOrigin: origin };
const send = vi.fn();
const connect = vi.fn();
const close = vi.fn();
class Socket extends EventTarget {
	constructor(url: string, protocols: string[]) {
		super();
		connect(url, protocols);
	}
	close() {
		close();
	}
}
beforeEach(() => {
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "internal");
	vi.stubEnv("VITE_API_BASE", origin);
	vi.stubEnv("VITE_YONDER_DEV_AUTOLOGIN", "0");
	vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
	vi.stubGlobal(
		"fetch",
		send.mockImplementation(async () => new Response("ok")),
	);
	vi.stubGlobal("WebSocket", Socket);
	invoke.mockResolvedValue(state);
});
afterEach(() => {
	localStorage.clear();
	sessionStorage.clear();
	vi.resetAllMocks();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});
test("only local shell origins, no wildcard origins even for opaque WKWebView", () => {
	for (const value of ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"])
		expect(nativeLocation(new URL(value) as unknown as Location)).toBe(true);
	for (const value of [
		"tauri://user@localhost",
		"https://tauri.localhost.other",
		"http://localhost",
		"tauri://localhost:9001",
		"https://tauri.localhost:444",
		"file:///tmp/index.html",
	])
		expect(nativeLocation(new URL(value) as unknown as Location)).toBe(false);
});
test("administrator credentials stay in IPC and grants never enter serializable state", async () => {
	expect(await request("login", "synthetic")).toEqual({ generation: "g1", target: null });
	expect(invoke).toHaveBeenCalledExactlyOnceWith("internal_admin", { action: "login", password: "synthetic" });
	expect(send).not.toHaveBeenCalled();
	invoke.mockRejectedValueOnce("conflict");
	await request("reset", undefined, "g1");
	expect(invoke.mock.calls.slice(-2)).toEqual([
		["internal_admin", { action: "reset", generation: "g1" }],
		["internal_admin", { action: "state" }],
	]);
	invoke.mockResolvedValueOnce(null);
	expect(await request("state")).toBeNull();
	invoke.mockResolvedValueOnce({ ok: true });
	expect(await request("logout")).toBeNull();
	for (const bad of [
		{ nativeGrant: "x" },
		{ nativeOrigin: "https://other.test" },
		{ generation: "" },
		{ code: 123456 },
	]) {
		invoke.mockResolvedValueOnce({ ...state, ...bad });
		await expect(request("state")).rejects.toThrow();
	}
	expect(localStorage.length + sessionStorage.length).toBe(0);
});
test("business refresh survives normal re-open but never crosses a generation, OS keychain or late writes", async () => {
	await prepareSession(state);
	const old = await createKeychainStorage();
	old.set("business");
	await prepareSession(state);
	expect((await createKeychainStorage()).get()).toBe("business");
	await prepareSession({ ...state, generation: "g2" });
	old.set("late");
	const fresh = await createKeychainStorage();
	expect(fresh.get()).toBeNull();
	fresh.set("next");
	await prepareSession(null);
	expect(fresh.get()).toBeNull();
	expect((await createKeychainStorage()).get()).toBeNull();
	expect(invoke).not.toHaveBeenCalled();
});
test("grant reaches only exact business routes including media with no redirect or cookie forwarding", async () => {
	const transport = installTransport(origin, vi.fn());
	await expect(fetch(`${origin}/v1/me`)).rejects.toThrow();
	const session = await request("state");
	if (!session) throw Error();
	transport.update(session);
	for (const url of [
		`${origin}/v1/auth/code`,
		new URL(`${origin}/files/a`),
		new Request(`${origin}/__test/updates/a/b`),
		"/v1/meetings",
	]) {
		await fetch(url, { headers: { "x-yonder-client": "shell" }, credentials: "include", redirect: "follow" });
		const [input, init] = send.mock.calls.at(-1) ?? [];
		expect(String(input)).not.toContain(state.nativeGrant);
		expect(init.headers.get("X-Yonder-Test-Grant")).toBe(state.nativeGrant);
		expect(init.headers.get("X-Yonder-Client")).toBe("shell");
		expect(init).toMatchObject({ credentials: "omit", redirect: "error", cache: "no-store" });
	}
	for (const path of ["/v1/dev/session", "/__test/login", "/files/../__test/state", "/v1/%2Fdev/"])
		await expect(fetch(origin + path)).rejects.toThrow();
	for (const foreign of [`${origin}.other/v1/me`, `${origin}:4433/v1/me`, "https://ipc.localhost/command"]) {
		await fetch(foreign);
		expect(send.mock.calls.at(-1)).toEqual([foreign, undefined]);
	}
	transport.stop();
	await expect(fetch("/files/a")).rejects.toThrow();
});
test("no write replay on expired grants; realtime and voice rotate without disrupting open sockets", async () => {
	const refresh = vi.fn();
	const transport = installTransport(origin, refresh);
	const session = await request("state");
	if (!session) throw Error();
	transport.update(session);
	send.mockResolvedValueOnce(Response.json({ error: { code: "native_grant_invalid" } }, { status: 401 }));
	await expect(fetch("/v1/thing", { method: "POST" })).rejects.toThrow();
	expect(refresh).toHaveBeenCalledOnce();
	expect(send).toHaveBeenCalledOnce();
	const socketOrigin = origin.replace("https", "wss");
	const first = `${socketOrigin}/v1/realtime?token=synthetic`;
	new WebSocket(first);
	expect(connect).toHaveBeenCalledWith(first, ["yonder-test", `yonder-test.${state.nativeGrant}`]);
	invoke.mockResolvedValueOnce({ ...state, nativeGrant: "b".repeat(64) });
	const next = await request("state");
	if (!next) throw Error();
	transport.update(next);
	expect(close).not.toHaveBeenCalled();
	const voice = `${socketOrigin}/v1/audio/transcriptions/realtime`;
	new WebSocket(new URL(voice));
	expect(connect).toHaveBeenLastCalledWith(voice, ["yonder-test", `yonder-test.${"b".repeat(64)}`]);
	expect(() => new WebSocket(`${socketOrigin}.other/v1/realtime`)).toThrow();
	expect(() => new WebSocket(`${socketOrigin}/v1/dev/session`)).toThrow();
	transport.stop();
	expect(close).toHaveBeenCalledTimes(2);
	expect(() => new WebSocket(first)).toThrow();
});

test("a shell without AbortSignal.any still sends the registration request and respects cancellation", async () => {
	const transport = installTransport(origin, vi.fn());
	const state = await request("state");
	if (!state) throw Error();
	transport.update(state);
	const controller = new AbortController();
	vi.stubGlobal("AbortSignal", {});
	await fetch("/v1/auth/sign-in", { method: "POST", signal: controller.signal });
	controller.abort();
	expect(send.mock.calls.at(-1)?.[1].signal.aborted).toBe(true);
	transport.stop();
});

test("only safe native stage errors reach the test screen", async () => {
	for (const code of ["storage", "connection", "rate_limit", "access_denied", "gateway", "invalid_response"]) {
		invoke.mockRejectedValueOnce(code);
		await expect(request("login", "synthetic")).rejects.toMatchObject({ message: code });
	}
	for (const detail of ["constructor", "synthetic-private-error", { message: "storage" }]) {
		invoke.mockRejectedValueOnce(detail);
		await expect(request("login", "synthetic")).rejects.toThrow("Internal service unavailable");
	}
	expect(send).not.toHaveBeenCalled();
});
