import { dehydrate, InfiniteQueryObserver } from "@tanstack/react-query";
import { persistQueryClientRestore, persistQueryClientSubscribe } from "@tanstack/react-query-persist-client";
import { afterEach, expect, test, vi } from "vitest";
import { applyChatHistoryClear, removeMessage, updateMessage } from "../realtime/message-cache.ts";
import { createMemoryStorage } from "../storage/index.ts";
import { CACHE_STORAGE_KEY, CACHE_VERSION, createPersister, createQueryClient, dehydrateOptions } from "./client.ts";
import { keys } from "./keys.ts";

afterEach(() => vi.useRealTimers());

const key = keys.messages.latest("chat");
const row = (id: string) => ({
	id,
	conversationId: "chat",
	senderId: "bot",
	senderKind: "bot" as const,
	type: "text" as const,
	body: id,
	version: 1,
	streaming: false,
	attachments: [],
	replyToId: null,
	editedAt: null,
	createdAt: "2026-12-01T00:00:00Z",
});

test("upgrades a v4 cache offline on first launch, preserving the latest cursor, local rows and original expiry", async () => {
	vi.useFakeTimers();
	const storage = createMemoryStorage();
	const old = createQueryClient();
	const latest = {
		items: [row("recent"), { ...row("temp_pending"), pending: true }, { ...row("temp_retry"), sendFailed: true }],
		nextCursor: "older-1",
		hasMore: true,
	};
	const older = Array.from({ length: 35 }, (_, i) => ({
		items: Array.from({ length: 30 }, (_, j) => row(`old-${i}-${j}`)),
		nextCursor: `older-${i + 2}`,
		hasMore: true,
	}));
	old.setQueryData(key, { pages: [latest, ...older], pageParams: [null, ...older.map((_, i) => `older-${i + 1}`)] });
	old.setQueryData(keys.meetings.liveScene(), { recording: false });
	old.setQueryData(keys.me(), { member: { id: "self" } });
	const timestamp = Date.now() - 5000;
	const legacy = JSON.stringify({ buster: "4", timestamp, clientState: dehydrate(old) });
	storage.set(CACHE_STORAGE_KEY, legacy);
	old.clear();
	const writes = vi.spyOn(storage, "set");
	for (let launch = 0; launch < 2; launch++) {
		const queryClient = createQueryClient();
		const persister = createPersister(storage);
		const options = { queryClient, persister, buster: CACHE_VERSION, dehydrateOptions };
		await persistQueryClientRestore(options);
		expect(queryClient.getQueryData(key)).toEqual({ pages: [latest], pageParams: [null] });
		expect(queryClient.getQueryData(keys.me())).toEqual({ member: { id: "self" } });
		expect(queryClient.getQueryData(keys.meetings.liveScene())).toBeUndefined();
		expect(writes).toHaveBeenCalledTimes(1);
		const saved = storage.get(CACHE_STORAGE_KEY) ?? "";
		expect(saved.length).toBeLessThan(legacy.length / 50);
		expect(JSON.parse(saved).timestamp).toBe(timestamp);
		const unsubscribe = persistQueryClientSubscribe(options);
		// A fresh response represents the initial page parameter as undefined, whereas JSON stored null.
		queryClient.setQueryData(key, { pages: [latest], pageParams: [undefined] });
		const load = vi.fn(async (_cursor: string | undefined) => older[0] ?? latest);
		const observer = new InfiniteQueryObserver(queryClient, {
			queryKey: key,
			initialPageParam: undefined as string | undefined,
			queryFn: ({ pageParam }) => load(pageParam),
			getNextPageParam: (page) => page.nextCursor,
		});
		const result = await observer.fetchNextPage();
		expect(load).toHaveBeenCalledExactlyOnceWith("older-1");
		expect(result.data?.pages).toEqual([latest, older[0]]);
		observer.destroy();
		for (let poll = 0; poll < 5; poll++) {
			queryClient.setQueryData(keys.meetings.liveScene(), { checkedAt: Date.now() });
			queryClient.setQueryData(keys.me(), { member: { id: "self" } });
			await vi.advanceTimersByTimeAsync(60_000);
		}
		unsubscribe();
		persister.dispose();
		expect(writes).toHaveBeenCalledTimes(1);
		queryClient.clear();
	}
});

test("persists recall, deletion and history clear even within the same clock tick and leaves loaded pages in memory", async () => {
	vi.useFakeTimers();
	const storage = createMemoryStorage();
	const queryClient = createQueryClient();
	const persister = createPersister(storage);
	const unsubscribe = persistQueryClientSubscribe({ queryClient, persister, buster: CACHE_VERSION, dehydrateOptions });
	const first = {
		items: [row("retract"), row("deleted"), row("clear-me"), { ...row("temp_local"), pending: true }],
		hasMore: true,
		nextCursor: "older",
	};
	const older = { items: [row("old-body")], hasMore: false, nextCursor: null };
	const history = { pages: [first, older], pageParams: [null, "older"] };
	queryClient.setQueryData(key, history);
	persister.flush();
	expect(queryClient.getQueryData(key)).toEqual(history);
	expect(storage.get(CACHE_STORAGE_KEY)).not.toContain("old-body");
	updateMessage(queryClient, {
		...row("retract"),
		body: "",
		version: 2,
		recalled: { by: "owner", at: row("retract").createdAt },
	});
	persister.flush();
	expect(storage.get(CACHE_STORAGE_KEY)).not.toContain('"body":"retract"');
	removeMessage(queryClient, "chat", "deleted");
	persister.flush();
	expect(storage.get(CACHE_STORAGE_KEY)).not.toContain("deleted");
	applyChatHistoryClear(queryClient, "chat", { messageId: "clear-me", createdAt: "2026-12-02T00:00:00Z" });
	persister.flush();
	expect(storage.get(CACHE_STORAGE_KEY)).not.toContain('"body":"clear-me"');
	expect(storage.get(CACHE_STORAGE_KEY)).toContain("temp_local");
	unsubscribe();
	queryClient.clear();
});

test("a failed upgrade write keeps the offline data readable and retries on restart", async () => {
	const storage = createMemoryStorage();
	const old = createQueryClient();
	const latest = { items: [row("local")], nextCursor: "prior", hasMore: true };
	old.setQueryData(key, { pages: [latest, { items: [row("discardable")] }], pageParams: [null, "prior"] });
	const legacy = JSON.stringify({ buster: "4", timestamp: Date.now(), clientState: dehydrate(old) });
	storage.set(CACHE_STORAGE_KEY, legacy);
	old.clear();
	const writes = vi.spyOn(storage, "set").mockImplementationOnce(() => {
		throw new Error("no space");
	});
	for (let launch = 0; launch < 2; launch++) {
		const queryClient = createQueryClient();
		await persistQueryClientRestore({ queryClient, persister: createPersister(storage), buster: CACHE_VERSION });
		expect(queryClient.getQueryData(key)).toEqual({ pages: [latest], pageParams: [null] });
		if (launch === 0) expect(storage.get(CACHE_STORAGE_KEY)).toBe(legacy);
		queryClient.clear();
	}
	expect(writes).toHaveBeenCalledTimes(2);
	expect(storage.get(CACHE_STORAGE_KEY)).not.toContain("discardable");
});
