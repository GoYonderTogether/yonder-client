import { dehydrate, InfiniteQueryObserver } from "@tanstack/react-query";
import { persistQueryClientRestore, persistQueryClientSubscribe } from "@tanstack/react-query-persist-client";
import { expect, test, vi } from "vitest";
import { applyChatHistoryClear, removeMessage, updateMessage } from "../realtime/message-cache.ts";
import { createMemoryStorage } from "../storage/index.ts";
import { CACHE_STORAGE_KEY, CACHE_VERSION, createPersister, createQueryClient, dehydrateOptions } from "./client.ts";
import { keys } from "./keys.ts";

const key = keys.messages.latest("daily");
const row = (n: number) => ({
	id: `m${n}`,
	conversationId: "daily",
	createdAt: new Date(1700000000000 + n * 1000).toISOString(),
	senderId: "bot",
	senderKind: "bot" as const,
	type: "text" as const,
	body: `text-${n}`,
	version: 1,
	streaming: false,
	attachments: [],
	replyToId: null,
	editedAt: null,
});
const rows = (start: number, count: number) => Array.from({ length: count }, (_, i) => row(i + start));
const local = [
	{ ...row(-1), id: "temp_pending", pending: true },
	{ ...row(-2), id: "temp_failed", sendFailed: true },
];
const history = (items: ReturnType<typeof row>[], nextCursor: string | null = null) => ({
	pages: [{ items, hasMore: !!nextCursor, nextCursor }],
	pageParams: [undefined],
});

test("300 realtime arrivals stay live but only the newest page and outbox survive restart; pagination has no gap", async () => {
	const storage = createMemoryStorage();
	const queryClient = createQueryClient();
	const persister = createPersister(storage);
	const options = { queryClient, persister, buster: CACHE_VERSION, dehydrateOptions };
	const stop = persistQueryClientSubscribe(options);
	queryClient.setQueryData(key, history([...local, ...rows(0, 30)]));
	for (const message of rows(30, 300)) updateMessage(queryClient, message);
	persister.flush();
	expect(queryClient.getQueryData<ReturnType<typeof history>>(key)?.pages[0]?.items).toHaveLength(332);
	stop();
	queryClient.clear();
	const restored = createQueryClient();
	await persistQueryClientRestore({ ...options, queryClient: restored, persister: createPersister(storage) });
	const load = vi.fn(async (cursor: string | undefined) => {
		const end = Number(cursor?.slice(1));
		return { items: rows(end - 30, 30), nextCursor: end > 30 ? row(end - 30).id : null, hasMore: end > 30 };
	});
	const observer = new InfiniteQueryObserver(restored, {
		queryKey: key,
		queryFn: ({ pageParam }) => load(pageParam),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (page) => page.nextCursor ?? undefined,
	});
	expect(observer.getCurrentResult().data?.pages[0]).toEqual({
		items: [...local, ...rows(300, 30)],
		nextCursor: "m300",
		hasMore: true,
	});
	for (let i = 0; i < 10; i++) await observer.fetchNextPage();
	expect(load).toHaveBeenNthCalledWith(1, "m300");
	expect(observer.getCurrentResult().hasNextPage).toBe(false);
	const all = observer
		.getCurrentResult()
		.data?.pages.slice()
		.reverse()
		.flatMap((p) => p.items);
	expect(all?.filter((m) => m.id.startsWith("m"))).toEqual(rows(0, 330));
	observer.destroy();
	restored.clear();
});

test("legacy migration keeps the whole boundary millisecond, not late old events, without changing expiry", async () => {
	const storage = createMemoryStorage();
	const old = createQueryClient();
	const twin = { ...row(10), id: "m10b" };
	const data = history([...rows(5, 35), twin, ...local, row(3)], "m5");
	old.setQueryData(key, data);
	const timestamp = Date.now() - 1_000;
	storage.set(CACHE_STORAGE_KEY, JSON.stringify({ buster: CACHE_VERSION, timestamp, clientState: dehydrate(old) }));
	old.clear();
	const writes = vi.spyOn(storage, "set");
	for (let i = 0; i < 2; i++) {
		const cache = await createPersister(storage).restoreClient();
		expect(cache?.timestamp).toBe(timestamp);
		expect(cache?.clientState.queries[0]?.state.data).toMatchObject({
			pages: [{ items: [...rows(10, 30), twin, ...local], hasMore: true, nextCursor: "m10" }],
		});
	}
	expect(writes).toHaveBeenCalledTimes(1);
});

test("deleting the boundary moves the cursor, recalls and clearing history cannot resurrect trimmed content", () => {
	const storage = createMemoryStorage();
	const queryClient = createQueryClient();
	const persister = createPersister(storage);
	const stop = persistQueryClientSubscribe({ queryClient, persister, buster: CACHE_VERSION, dehydrateOptions });
	queryClient.setQueryData(key, history([...rows(0, 40), ...local]));
	persister.flush();
	expect(storage.get(CACHE_STORAGE_KEY)).toContain('"nextCursor":"m10"');
	removeMessage(queryClient, "daily", "m10");
	updateMessage(queryClient, { ...row(15), body: "", version: 2, recalled: { by: "owner", at: row(39).createdAt } });
	persister.flush();
	const raw = storage.get(CACHE_STORAGE_KEY);
	expect(raw).toContain('"nextCursor":"m9"');
	expect(raw).not.toContain('"text-10"');
	expect(raw).not.toContain('"text-15"');
	applyChatHistoryClear(queryClient, "daily", { messageId: "m39", createdAt: row(39).createdAt });
	persister.flush();
	expect(storage.get(CACHE_STORAGE_KEY)).not.toContain('"text-39"');
	expect(storage.get(CACHE_STORAGE_KEY)).toContain("temp_failed");
	stop();
	queryClient.clear();
});
