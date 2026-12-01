// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { deviceTimeZone, useMemoryActions, useMemoryDays } from "./memory.ts";

const api = vi.hoisted(() => ({
	memoryDays: vi.fn(),
	deleteMemory: vi.fn(),
	answerMemoryQuestion: vi.fn(),
	flushQueryCache: vi.fn(),
}));
vi.mock("../query/provider.tsx", () => ({
	useApi: () => api,
	useData: () => ({ api, flushQueryCache: api.flushQueryCache }),
}));

/** A client is made per test, so the wrapper is a component at module level that reads it from props. */
function Client({ client, children }: { client: QueryClient; children: ReactNode }) {
	return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const page = { items: [], nextCursor: "older" };

test("flat and grouped timeline requests keep separate caches and send the device time zone", async () => {
	const zone = deviceTimeZone();
	expect(zone).toBeTruthy();
	api.memoryDays.mockResolvedValue(page);
	const client = new QueryClient();
	const wrapper = ({ children }: { children: ReactNode }) => <Client client={client}>{children}</Client>;
	const hook = renderHook(() => useMemoryDays(), { wrapper });
	await waitFor(() => expect(api.memoryDays).toHaveBeenCalledTimes(1));
	expect(api.memoryDays.mock.calls[0]).toEqual([undefined, zone]);
	await act(async () => {
		await hook.result.current.fetchNextPage();
	});
	expect(api.memoryDays.mock.calls[1]).toEqual(["older", zone]);
	const grouped = renderHook(() => useMemoryDays({ spans: true }), { wrapper });
	await waitFor(() => expect(grouped.result.current.isPlaceholderData).toBe(false));
	expect(api.memoryDays.mock.calls[2]).toEqual([undefined, zone, { spans: true }]);
	expect(client.getQueryData(keys.memory.days())).toBeDefined();
	expect(client.getQueryData(keys.memory.days(true))).toBeDefined();
	client.clear();
});

test("deleting and organizing refresh the timeline", async () => {
	api.deleteMemory.mockResolvedValue({ ok: true });
	const client = new QueryClient();
	client.setQueryData(keys.memory.days(), { pages: [page], pageParams: [undefined] });
	const wrapper = ({ children }: { children: ReactNode }) => <Client client={client}>{children}</Client>;
	const hook = renderHook(() => useMemoryActions(), { wrapper });
	act(() => hook.result.current.remove.mutate("entry-1"));
	await waitFor(() => expect(hook.result.current.remove.isSuccess).toBe(true));
	expect(api.deleteMemory).toHaveBeenCalledWith("entry-1");
	expect(client.getQueryState(keys.memory.days())?.isInvalidated).toBe(true);
	client.clear();
});

test("a confirmed timeline answer flushes the refreshed days before reload", async () => {
	api.answerMemoryQuestion.mockResolvedValue({ question: { entityId: "ent-a" } });
	const client = new QueryClient();
	client.setQueryData(keys.memory.entity("ent-a"), { name: "Avery" });
	const wrapper = ({ children }: { children: ReactNode }) => <Client client={client}>{children}</Client>;
	const hook = renderHook(() => useMemoryActions(), { wrapper });
	await act(() => hook.result.current.answer.mutateAsync({ id: "entry-1", answer: { text: "Owner answer" } }));
	expect(client.getQueryState(keys.memory.entity("ent-a"))?.isInvalidated).toBe(true);
	expect(api.flushQueryCache).toHaveBeenCalledOnce();
	client.clear();
});
