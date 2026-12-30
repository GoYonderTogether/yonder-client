import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { applyServerEvent } from "./events.ts";

const change = { type: "memory.changed", eventId: "page", at: "2026-12-30T01:00:00Z", source: "connector" } as const;
const list = keys.memory.recordList("owner", { view: "all", limit: 500 });
const record = { id: "event:one", connector: "custom:chat", text: "original" };
const page = (value: number) => ({ items: [{ ...record, value }] });
const options = {
	queryKey: list,
	initialPageParam: 0,
	getNextPageParam: (_page: ReturnType<typeof page>, pages: unknown[]) => pages.length,
	staleTime: 15_000,
};

test("a committed batch refreshes open recall and matching search, leaving saved rows and opened originals untouched", async () => {
	const client = new QueryClient();
	let version = 0;
	const read = vi.fn(async () => page(++version));
	const observer = new InfiniteQueryObserver(client, { ...options, queryFn: read });
	const stop = observer.subscribe(() => {});
	await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
	const untouched = [
		keys.memory.recordList("owner", { view: "home" }),
		keys.memory.recordList("owner", { view: "all", mode: "files" }),
		keys.memory.recordList("owner", { view: "all", kind: "note" }),
		keys.memory.record("owner", record.id),
		keys.memory.evidence("owner", "one", { threadId: "chat" }),
		keys.memory.original("owner", "one"),
	];
	const search = keys.memory.recordList("owner", { view: "all", kind: "event", q: "example" });
	for (const key of [...untouched, search]) client.setQueryData(key, record);
	applyServerEvent(client, change);
	await vi.waitFor(() => expect(observer.getCurrentResult().data?.pages).toEqual([page(2)]));
	expect(read).toHaveBeenCalledTimes(2);
	for (const key of untouched) {
		expect(client.getQueryState(key)?.isInvalidated).toBe(false);
		expect(client.getQueryData(key)).toEqual(record);
	}
	expect(client.getQueryState(search)?.isInvalidated).toBe(true);
	stop();
	client.clear();
});

test("backfill cannot restart pagination, discard the open history or re-fetch all old pages on return", async () => {
	const client = new QueryClient();
	const pages: number[] = [];
	let release!: () => void;
	const pending = new Promise<void>((resolve) => {
		release = resolve;
	});
	const read = async ({ pageParam }: { pageParam: number }) => {
		pages.push(pageParam);
		if (pageParam === 1) await pending;
		return page(pageParam);
	};
	const observer = new InfiniteQueryObserver(client, { ...options, queryFn: read });
	const stop = observer.subscribe(() => {});
	await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
	const next = observer.fetchNextPage();
	for (let i = 0; i < 8; i++) applyServerEvent(client, change);
	release();
	await next;
	applyServerEvent(client, change);
	expect(pages).toEqual([0, 1]);
	expect(observer.getCurrentResult().data?.pages).toEqual([page(0), page(1)]);
	stop();
	const reopened = new InfiniteQueryObserver(client, { ...options, queryFn: read });
	const leave = reopened.subscribe(() => {});
	await vi.waitFor(() => expect(reopened.getCurrentResult().isSuccess).toBe(true));
	expect(pages).toEqual([0, 1, 0]);
	leave();
	client.clear();
});

test("a stale first read gets one trailing refresh even when many events arrive before it finishes", async () => {
	const client = new QueryClient();
	let release!: () => void;
	const pending = new Promise<void>((resolve) => {
		release = resolve;
	});
	const read = vi
		.fn(async () => page(2))
		.mockImplementationOnce(async () => {
			await pending;
			return page(1);
		});
	const observer = new InfiniteQueryObserver(client, { ...options, queryFn: read });
	const stop = observer.subscribe(() => {});
	for (let i = 0; i < 8; i++) applyServerEvent(client, change);
	release();
	await vi.waitFor(() => expect(observer.getCurrentResult().data?.pages).toEqual([page(2)]));
	expect(read).toHaveBeenCalledTimes(2);
	stop();
	client.clear();
});

test("revocation still removes an original, a private preview and a delayed page during backfill", async () => {
	const client = new QueryClient();
	const evidence = keys.memory.original("owner", "one");
	client.setQueryData(evidence, record);
	client.setQueryData(list, { pages: [page(0), page(1)], pageParams: [0, 1] });
	let release!: () => void;
	const pending = new Promise<void>((resolve) => {
		release = resolve;
	});
	const read = vi
		.fn(async () => ({ items: [] as ReturnType<typeof page>["items"] }))
		.mockImplementationOnce(async () => {
			await pending;
			return page(2);
		});
	const observer = new InfiniteQueryObserver(client, { ...options, queryFn: read });
	const stop = observer.subscribe(() => {});
	const next = observer.fetchNextPage();
	applyServerEvent(client, change);
	applyServerEvent(client, { type: "connectors.changed", at: change.at, eventId: "revoked" });
	expect(client.getQueryData(evidence)).toBeUndefined();
	expect(JSON.stringify(client.getQueryData(list))).not.toContain(record.text);
	release();
	await next;
	await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));
	expect(JSON.stringify(client.getQueryData(list))).not.toContain(record.text);
	stop();
	client.clear();
});
