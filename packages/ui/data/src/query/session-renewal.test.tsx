// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { useSessionStore } from "../auth/session-store.ts";
import { createMemoryStorage } from "../storage/index.ts";
import { DataProvider, useData } from "./provider.tsx";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const session = (id: string) => ({ accessToken: id, refreshToken: `refresh-${id}`, expiresIn: 1_800 });

function pendingResponse() {
	let resolve!: (response: Response) => void;
	const promise = new Promise<Response>((finish) => {
		resolve = finish;
	});
	return { promise, resolve };
}

async function signIn() {
	vi.useFakeTimers();
	const sockets: string[] = [];
	vi.stubGlobal(
		"WebSocket",
		class extends EventTarget {
			constructor(url: string) {
				super();
				sockets.push(new URL(url).searchParams.get("token") ?? "");
			}
			close() {}
		},
	);
	const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("offline"));
	vi.stubGlobal("fetch", fetch);
	let refresh: string | null = null;
	const storage = createMemoryStorage();
	const refreshTokenStorage = {
		get: () => refresh,
		set: (value: string | null) => {
			refresh = value;
		},
	};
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
	const view = renderHook(() => useData(), { wrapper });
	await advance(1);
	await act(() => view.result.current.startSession(session("first")));
	return { ...view, fetch, sockets, refreshTokenStorage };
}

test("a signed-in shell renews before expiry, shares in-flight rotation, and schedules the replacement", async () => {
	const { result, fetch, unmount, refreshTokenStorage } = await signIn();
	try {
		await advance(28 * 60_000 - 1);
		expect(fetch).not.toHaveBeenCalled();
		const pending = pendingResponse();
		fetch.mockReturnValueOnce(pending.promise);
		await advance(1);
		expect(fetch).toHaveBeenCalledOnce();
		const ongoing = result.current.client.refreshSession();
		window.dispatchEvent(new Event("online"));
		pending.resolve(Response.json(session("second")));
		expect(await ongoing).toBe(true);
		expect(fetch).toHaveBeenCalledOnce();
		expect(refreshTokenStorage.get()).toBe("refresh-second");
		fetch.mockResolvedValueOnce(Response.json(session("third")));
		await advance(28 * 60_000);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({ refreshToken: "refresh-second" });
		expect(result.current.client.accessToken).toBe("third");
		await act(() => result.current.signOutLocal());
		await advance(60 * 60_000);
		expect(fetch).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
	}
});

test.each([true, false])(
	"long outages never use an expired handshake and recover, online event: %s",
	async (online) => {
		const { result, fetch, sockets, unmount, refreshTokenStorage } = await signIn();
		try {
			await advance(3 * 60 * 60_000);
			expect(fetch.mock.calls.length).toBeGreaterThan(10);
			expect(result.current.client.accessToken).toBeNull();
			expect(refreshTokenStorage.get()).toBe("refresh-first");
			expect(useSessionStore.getState().status).toBe("signed-in");
			result.current.realtime.connect();
			await advance(1);
			expect(sockets).toEqual([]);
			fetch.mockResolvedValueOnce(Response.json(session("second")));
			if (online) window.dispatchEvent(new Event("online"));
			await advance(online ? 3_000 : 33_000);
			expect(result.current.client.accessToken).toBe("second");
			expect(sockets).toEqual(["second"]);
		} finally {
			result.current.realtime.stop();
			unmount();
		}
	},
);

test("a stalled refresh releases the shared request and retries automatically", async () => {
	const { result, fetch, unmount } = await signIn();
	try {
		fetch.mockImplementationOnce(
			(_url, init) =>
				new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
		);
		fetch.mockResolvedValueOnce(Response.json(session("recovered")));
		await advance(29 * 60_000);
		expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(result.current.client.accessToken).toBe("recovered");
	} finally {
		unmount();
	}
});

test("a conclusive rejection ends renewal without a user request or a socket close", async () => {
	const { result, fetch, unmount, refreshTokenStorage } = await signIn();
	try {
		fetch.mockResolvedValueOnce(new Response("{}", { status: 401 }));
		await advance(60 * 60_000);
		expect(fetch).toHaveBeenCalledOnce();
		expect(refreshTokenStorage.get()).toBeNull();
		expect(result.current.client.accessToken).toBeNull();
		expect(result.current.realtime.status).toBe("stopped");
		expect(useSessionStore.getState().status).toBe("signed-out");
	} finally {
		unmount();
	}
});

test("late renewal cannot sign out a new account, and unmount cancels future renewals", async () => {
	const { result, fetch, unmount } = await signIn();
	const pending = pendingResponse();
	fetch.mockReturnValueOnce(pending.promise);
	await advance(28 * 60_000);
	await act(() => result.current.startSession(session("other")));
	pending.resolve(new Response("{}", { status: 401 }));
	await advance(1);
	expect(result.current.client.accessToken).toBe("other");
	expect(useSessionStore.getState().status).toBe("signed-in");
	unmount();
	await advance(60 * 60_000);
	expect(fetch).toHaveBeenCalledOnce();
});
