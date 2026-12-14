// @vitest-environment jsdom
import { dehydrate } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode, StrictMode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { useSessionStore } from "../auth/session-store.ts";
import { WEB_SESSION_EXPIRY } from "../auth/web-session.ts";
import { createMemoryStorage } from "../storage/index.ts";
import { CACHE_STORAGE_KEY, CACHE_VERSION, createQueryClient } from "./client.ts";
import { keys } from "./keys.ts";
import { DataProvider, useData, useDataQueryClient } from "./provider.tsx";

afterEach(() => vi.unstubAllGlobals());

test("a shell sign-in keeps both tokens while removing the previous account's cached data", async () => {
	useSessionStore.setState({ booting: true, status: "unknown" });
	const storage = createMemoryStorage();
	storage.set("locale", "zh-CN");
	storage.set("installation-id", "same-installation");
	const refreshTokenStorage = { get: () => null, set: vi.fn() };
	const onSessionChange = vi.fn();
	const wrapper = ({ children }: { children: ReactNode }) => (
		<StrictMode>
			<DataProvider
				baseUrl=""
				appVersion="test"
				clientKind="shell"
				storage={storage}
				refreshTokenStorage={refreshTokenStorage}
				onSessionChange={onSessionChange}
			>
				{children}
			</DataProvider>
		</StrictMode>
	);
	const result = renderHook(() => ({ ...useData(), query: useDataQueryClient() }), { wrapper });
	await waitFor(() => expect(useSessionStore.getState().booting).toBe(false));
	vi.useFakeTimers();
	result.result.current.query.setQueryData(keys.me(), { name: "old" });
	result.result.current.query.setQueryData(keys.contactSearch("a"), ["temporary"]);
	await act(() => vi.advanceTimersByTimeAsync(1000));
	const saved = JSON.parse(storage.get("yonder.query-cache") ?? "{}");
	expect(saved.clientState.queries.map((query: { queryKey: unknown[] }) => query.queryKey[0])).toContain("me");
	expect(saved.clientState.queries.map((query: { queryKey: unknown[] }) => query.queryKey[0])).not.toContain(
		"contact-search",
	);
	result.result.current.query.setQueryData(keys.quota(), { balance: 42 });
	await act(() => result.result.current.startSession({ accessToken: "new-access", refreshToken: "new-refresh" }));
	expect(result.result.current.client.accessToken).toBe("new-access");
	expect(refreshTokenStorage.set).toHaveBeenCalledWith("new-refresh");
	expect(result.result.current.query.getQueryData(keys.quota())).toBeUndefined();
	expect(storage.get("locale")).toBe("zh-CN");
	expect(useSessionStore.getState().status).toBe("signed-in");
	await act(() => vi.advanceTimersByTimeAsync(1000));
	expect(storage.get("yonder.query-cache")).toBeNull();
	result.result.current.query.setQueryData(keys.me(), { name: "new" });
	onSessionChange.mockClear();
	await act(async () => {
		await Promise.all([result.result.current.signOutLocal(), result.result.current.signOutLocal()]);
	});
	expect(onSessionChange).toHaveBeenCalledOnce();
	result.unmount();
	await act(() => vi.advanceTimersByTimeAsync(1000));
	expect(storage.get("yonder.query-cache")).toBeNull();
	expect(storage.get("installation-id")).toBe("same-installation");
	vi.useRealTimers();
});

test("a legacy web profile can open offline until the server confirms that its session ended", async () => {
	const storage = createMemoryStorage();
	const cached = createQueryClient();
	const profile = { member: { id: "returning-user" } };
	cached.setQueryData(keys.me(), profile);
	storage.set(
		CACHE_STORAGE_KEY,
		JSON.stringify({ buster: CACHE_VERSION, timestamp: Date.now(), clientState: dehydrate(cached) }),
	);
	cached.clear();

	const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
	vi.stubGlobal("fetch", fetch);
	const wrapper = ({ children }: { children: ReactNode }) => (
		<DataProvider baseUrl="" appVersion="test" clientKind="web" storage={storage}>
			{children}
		</DataProvider>
	);
	const offline = renderHook(() => useData(), { wrapper });
	await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
	expect(useSessionStore.getState()).toMatchObject({ status: "signed-in", booting: false });
	expect(offline.result.current.client.accessToken).toBeNull();
	expect(Number(storage.get(WEB_SESSION_EXPIRY))).toBeGreaterThan(Date.now());
	offline.unmount();

	fetch.mockResolvedValueOnce(new Response("{}", { status: 401 }));
	const confirmed = renderHook(() => useData(), { wrapper });
	await waitFor(() => expect(useSessionStore.getState().status).toBe("signed-out"));
	expect(storage.get(WEB_SESSION_EXPIRY)).toBe("0");
	confirmed.unmount();

	const reopened = renderHook(() => ({ ...useData(), query: useDataQueryClient() }), { wrapper });
	await waitFor(() => expect(useSessionStore.getState()).toMatchObject({ status: "unknown", booting: false }));
	await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
	expect(reopened.result.current.client.accessToken).toBeNull();
	expect(reopened.result.current.query.getQueryData(keys.me())).toEqual(profile);
	expect(storage.get(WEB_SESSION_EXPIRY)).toBe("0");
	reopened.unmount();

	fetch.mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: "restored-access" })));
	const retried = renderHook(() => useData(), { wrapper });
	await waitFor(() => expect(useSessionStore.getState()).toMatchObject({ status: "signed-in", booting: false }));
	expect(fetch).toHaveBeenCalledTimes(4);
	expect(retried.result.current.client.accessToken).toBe("restored-access");
	retried.unmount();
});

function offlineBootstrap(known: boolean) {
	vi.useFakeTimers();
	vi.stubGlobal("WebSocket", undefined);
	const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
	vi.stubGlobal("fetch", fetch);
	const storage = createMemoryStorage();
	if (known) storage.set(WEB_SESSION_EXPIRY, String(Date.now() + 60_000));
	const wrapper = ({ children }: { children: ReactNode }) => (
		<StrictMode>
			<DataProvider baseUrl="" appVersion="test" clientKind="web" storage={storage}>
				{children}
			</DataProvider>
		</StrictMode>
	);
	return { ...renderHook(() => useData(), { wrapper }), fetch };
}

test.each([true, false])("offline bootstrap recovers without remounting, cached session: %s", async (known) => {
	const { result, fetch, unmount } = offlineBootstrap(known);
	await act(() => vi.advanceTimersByTimeAsync(1));
	expect(fetch).toHaveBeenCalledOnce();
	expect(useSessionStore.getState()).toMatchObject({ status: known ? "signed-in" : "unknown", booting: false });
	try {
		fetch.mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: "restored" })));
		await act(async () => {
			if (known) {
				window.dispatchEvent(new Event("online"));
				window.dispatchEvent(new Event("focus"));
			}
			await vi.advanceTimersByTimeAsync(60_000);
		});
		expect(result.current.client.accessToken).toBe("restored");
		expect(useSessionStore.getState().status).toBe("signed-in");
		expect(fetch).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test.each(["sign out", "sign in", "unmount", "rejection"])("bootstrap retries stop on %s", async (action) => {
	const { result, fetch, unmount } = offlineBootstrap(true);
	await act(() => vi.advanceTimersByTimeAsync(1));
	expect(fetch).toHaveBeenCalledOnce();
	try {
		if (action === "sign out") await act(() => result.current.signOutLocal());
		if (action === "sign in") await act(() => result.current.startSession({ accessToken: "other" }));
		if (action === "unmount") unmount();
		if (action === "rejection") {
			fetch.mockResolvedValueOnce(new Response("{}", { status: 401 }));
			await act(() => vi.advanceTimersByTimeAsync(2_000));
			expect(useSessionStore.getState().status).toBe("signed-out");
		}
		window.dispatchEvent(new Event("focus"));
		await act(() => vi.advanceTimersByTimeAsync(60_000));
		expect(fetch).toHaveBeenCalledTimes(action === "rejection" ? 2 : 1);
		if (action === "sign in") expect(result.current.client.accessToken).toBe("other");
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("shell startup keeps polling after its short delays and recovers without a focus event", async () => {
	vi.useFakeTimers();
	vi.stubGlobal("WebSocket", undefined);
	const fetch = vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
	vi.stubGlobal("fetch", fetch);
	const storage = createMemoryStorage();
	const refreshTokenStorage = { get: () => "first", set: vi.fn() };
	const wrapper = ({ children }: { children: ReactNode }) => (
		<DataProvider
			baseUrl=""
			appVersion="test"
			clientKind="shell"
			storage={storage}
			refreshTokenStorage={refreshTokenStorage}
		>
			{children}
		</DataProvider>
	);
	const { result, unmount } = renderHook(() => useData(), { wrapper });
	try {
		await act(() => vi.advanceTimersByTimeAsync(1));
		await act(() => vi.advanceTimersByTimeAsync(120_000));
		const stalled = fetch.mock.calls.length;
		expect(stalled).toBeGreaterThanOrEqual(5);
		expect(refreshTokenStorage.set).not.toHaveBeenCalled();
		const connect = vi.spyOn(result.current.realtime, "connect");
		fetch.mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: "active", refreshToken: "second" })));
		// No `online` or `focus` event: the longest retry interval has to recover on its own.
		await act(() => vi.advanceTimersByTimeAsync(60_000));
		expect(fetch.mock.calls.length).toBeGreaterThan(stalled);
		expect(result.current.client.accessToken).toBe("active");
		expect(connect).toHaveBeenCalledOnce();
		expect(refreshTokenStorage.set).toHaveBeenCalledExactlyOnceWith("second");
	} finally {
		unmount();
		vi.useRealTimers();
	}
});
