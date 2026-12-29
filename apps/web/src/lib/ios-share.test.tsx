// @vitest-environment jsdom

import { QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ApiClient } from "@yonder/api-client";
import { createMemoryStorage, DataProvider, keys, useData, useSessionStore } from "@yonder/ui-data";
import type { ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { clearShareDestination, donateShareRecipient, syncShareDestination, useIosShareRecovery } from "./ios-share.ts";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const main = {
	id: "main",
	isPrimary: true,
	kind: "direct",
	members: [
		{ memberId: "alice", kind: "person" },
		{ memberId: "mybot", kind: "bot", displayName: "小野" },
	],
};
const baseUrl = "https://example.org";
const command = "plugin:yonder-ios-keychain|set_share_destination";

function session() {
	const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const tokens = {
		getAccessToken: vi.fn(() => "access"),
		setAccessToken: vi.fn(),
		getRefreshToken: () => "private",
	};
	const client = new ApiClient({ baseUrl, clientKind: "shell", appVersion: "test", tokens });
	const request = vi.spyOn(client, "request");
	return { client, request, queries, tokens };
}

beforeEach(() => {
	invoke.mockReset();
});

test("only a live primary chat grants sharing and renewals replace just the short-lived token", async () => {
	const { client, request, queries, tokens } = session();
	queries.setQueryData(keys.conversations.list(), { items: [{ ...main, id: "old" }] });
	request.mockResolvedValue({ items: [{ ...main, id: "other", isPrimary: false }, main] });
	await syncShareDestination(client, queries);
	expect(request).toHaveBeenCalledWith("/v1/conversations");
	expect(invoke).toHaveBeenCalledOnce();
	expect(JSON.parse(invoke.mock.calls[0]?.[1].value)).toEqual({
		accountId: "alice",
		conversationId: "main",
		botName: "小野",
		baseURL: baseUrl,
		accessToken: "access",
	});
	tokens.getAccessToken.mockReturnValue("renewed");
	await syncShareDestination(client, queries);
	expect(JSON.parse(invoke.mock.calls[1]?.[1].value).accessToken).toBe("renewed");
	donateShareRecipient("alice", "main");
	await clearShareDestination();
	expect(invoke).toHaveBeenNthCalledWith(3, "plugin:yonder-ios-keychain|donate_share_recipient", {
		owner: "alice",
		conversation: "main",
	});
	expect(invoke).toHaveBeenLastCalledWith(command, { value: null });
});

test.each([{ kind: "group" }, { visit: { role: "host" } }, { isPrimary: false }, { members: [] }])(
	"non-primary or unverified destinations cannot receive shares %o",
	async (override) => {
		const { client, request, queries } = session();
		request.mockResolvedValue({ items: [{ ...main, ...override }] });
		await syncShareDestination(client, queries);
		expect(invoke).toHaveBeenCalledWith(command, { value: null });
	},
);

test("a late conversation response cannot restore a signed-out destination", async () => {
	const { client, request, queries } = session();
	let finish!: (response: unknown) => void;
	request.mockReturnValue(
		new Promise((resolve) => {
			finish = resolve;
		}),
	);
	const update = syncShareDestination(client, queries);
	await clearShareDestination();
	finish({ items: [main] });
	await update;
	expect(invoke.mock.calls).toEqual([[command, { value: null }]]);
});

test("an offline restore cannot authorize the old cached profile or discard confirmed pending sends", async () => {
	const { client, request, queries } = session();
	queries.setQueryData(keys.conversations.list(), { items: [main] });
	request.mockRejectedValue(new Error("offline"));
	await syncShareDestination(client, queries);
	expect(invoke).not.toHaveBeenCalled();
});

test("shell login, foreground, reconnect and rotation restore pending delivery, and logout stops recovery", async () => {
	const storage = createMemoryStorage();
	const requests = vi.fn(async (url: string) => {
		if (url.endsWith("/v1/auth/refresh")) return Response.json({ accessToken: "second", expiresIn: 1800 });
		return Response.json({ items: [main] });
	});
	vi.stubGlobal("fetch", requests);
	vi.stubGlobal(
		"WebSocket",
		class extends EventTarget {
			close() {}
		},
	);
	let refresh: string | null = null;
	const refreshTokenStorage = {
		get: () => refresh,
		set: (v: string | null) => {
			refresh = v;
		},
	};
	const wrapper = ({ children }: { children: ReactNode }) => (
		<DataProvider
			storage={storage}
			baseUrl={baseUrl}
			appVersion="test"
			clientKind="shell"
			refreshTokenStorage={refreshTokenStorage}
			onSessionReady={syncShareDestination}
			onSessionChange={clearShareDestination}
		>
			{children}
		</DataProvider>
	);
	const view = renderHook(
		() => {
			useIosShareRecovery(true);
			return useData();
		},
		{ wrapper },
	);
	const writes = () => invoke.mock.calls.filter(([name, args]) => name === command && args.value !== null);
	try {
		await waitFor(() => expect(useSessionStore.getState().status).toBe("signed-out"));
		await act(() =>
			view.result.current.startSession({ accessToken: "first", refreshToken: "private", expiresIn: 1800 }),
		);
		await waitFor(() => expect(writes()).toHaveLength(1));
		document.dispatchEvent(new Event("visibilitychange"));
		await waitFor(() => expect(writes()).toHaveLength(2));
		window.dispatchEvent(new Event("online"));
		await waitFor(() => expect(writes()).toHaveLength(3));
		await act(async () => {
			await view.result.current.client.refreshSession();
		});
		await waitFor(() => expect(writes()).toHaveLength(4));
		expect(JSON.parse(writes()[3]?.[1].value).accessToken).toBe("second");
		await act(() => view.result.current.signOutLocal());
		window.dispatchEvent(new Event("online"));
		expect(writes()).toHaveLength(4);
		expect(invoke).toHaveBeenLastCalledWith(command, { value: null });
	} finally {
		view.unmount();
		vi.unstubAllGlobals();
	}
});
