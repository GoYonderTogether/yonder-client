// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { useRecord, useRecordActions, useRecords, useRecordTags } from "./records.ts";

const api = vi.hoisted(() => ({
	record: vi.fn(),
	records: vi.fn(),
	deleteRecord: vi.fn(),
	recordTags: vi.fn(),
	updateRecord: vi.fn(),
}));
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));
vi.mock("./account.ts", () => ({ usePerson: () => ({ id: "owner" }) }));

const note = { id: "note:1", title: "A note" };
const keep = { id: "note:2", title: "Another note" };
const page = { items: [note, keep], nextCursor: null };
function mount() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: 60000 }, mutations: { retry: false } },
	});
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	api.record.mockResolvedValue(note);
	api.recordTags.mockResolvedValue({ items: [] });
	api.records.mockResolvedValue(page);
	const hook = renderHook(
		() => ({
			detail: useRecord(note.id),
			home: useRecords({ view: "home", limit: 40 }),
			recall: useRecords({ view: "all", q: "note" }),
			...useRecordActions(),
			tagIndex: useRecordTags(),
		}),
		{ wrapper },
	);
	return { client, ...hook };
}

afterEach(() => {
	cleanup();
	vi.resetAllMocks();
});

test("deleting while detail is mounted refreshes both lists without reading the deleted note again", async () => {
	const { client, result, unmount } = mount();
	await waitFor(() => expect(result.current.home.records).toHaveLength(2));
	expect(result.current.detail.data).toEqual(note);
	const past = keys.memory.recordList("owner", { view: "all", kind: "note" });
	client.setQueryData(past, { pages: [page], pageParams: [undefined] });
	client.setQueryData(keys.memory.recordList("other", { view: "home" }), { pages: [page], pageParams: [undefined] });
	api.deleteRecord.mockResolvedValue({ ok: true });
	// A slow reconciliation must not block closing the detail or showing the shorter lists.
	api.records.mockImplementation(() => new Promise(() => {}));
	api.record.mockRejectedValue(new Error("404"));
	await act(async () => {
		await result.current.remove.mutateAsync(note.id);
	});
	await waitFor(() => expect(result.current.remove.isSuccess).toBe(true));
	expect(api.deleteRecord).toHaveBeenCalledWith(note.id);
	expect(api.record).toHaveBeenCalledTimes(1);
	expect(result.current.detail.isError).toBe(false);
	expect(result.current.home.records).toEqual([keep]);
	expect(result.current.recall.records).toEqual([keep]);
	expect(api.records).toHaveBeenCalledTimes(4);
	expect(result.current.home.isFetching).toBe(true);
	expect(client.getQueryState(keys.memory.recordList("other", { view: "home" }))?.isInvalidated).toBe(false);
	expect(client.getQueryData(past)).toMatchObject({ pages: [{ items: [keep] }] });
	expect(client.getQueryState(past)?.isInvalidated).toBe(true);
	expect(result.current.detail.data).toEqual(note);
	unmount();
	expect(client.getQueryState(keys.memory.record("owner", note.id))).toBeUndefined();
});

test("deleting an inactive detail evicts only that note without reloading an unrelated open one", async () => {
	const { client, result } = mount();
	await waitFor(() => expect(result.current.home.records).toHaveLength(2));
	client.setQueryData(keys.memory.record("owner", keep.id), keep);
	api.deleteRecord.mockResolvedValue({ ok: true });
	api.records.mockResolvedValue({ items: [note], nextCursor: null });
	await act(async () => {
		await result.current.remove.mutateAsync(keep.id);
	});
	await waitFor(() => expect(result.current.remove.isSuccess).toBe(true));
	expect(client.getQueryState(keys.memory.record("owner", keep.id))).toBeUndefined();
	expect(result.current.detail.data).toEqual(note);
	expect(api.record).toHaveBeenCalledTimes(1);
});

test("a failed delete preserves the visible detail and lists and reports the error", async () => {
	const { result } = mount();
	await waitFor(() => expect(result.current.home.records).toHaveLength(2));
	const error = new Error("offline");
	api.deleteRecord.mockRejectedValue(error);
	act(() => result.current.remove.mutate(note.id));
	await waitFor(() => expect(result.current.remove.error).toBe(error));
	expect(result.current.detail.data).toEqual(note);
	expect(result.current.home.records).toEqual([note, keep]);
	expect(result.current.recall.records).toEqual([note, keep]);
	expect(api.records).toHaveBeenCalledTimes(2);
	expect(api.record).toHaveBeenCalledTimes(1);
});

test("a saved edit updates the tag index and deletion removes its last use", async () => {
	const { result } = mount();
	await waitFor(() => expect(result.current.tagIndex.isSuccess).toBe(true));
	const tag = { name: "吃饭", count: 1, pinned: false };
	api.updateRecord.mockResolvedValue({ ...note, tags: [tag.name] });
	api.recordTags.mockResolvedValue({ items: [tag] });
	await act(() => result.current.change.mutateAsync({ id: note.id, tags: [tag.name] }));
	await waitFor(() => expect(result.current.tagIndex.tags).toEqual([tag]));
	api.deleteRecord.mockResolvedValue({ ok: true });
	api.recordTags.mockResolvedValue({ items: [] });
	await act(() => result.current.remove.mutateAsync(note.id));
	await waitFor(() => expect(result.current.tagIndex.tags).toEqual([]));
});
