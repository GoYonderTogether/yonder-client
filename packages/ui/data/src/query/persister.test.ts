import { dehydrate } from "@tanstack/react-query";
import { persistQueryClientRestore, persistQueryClientSubscribe } from "@tanstack/react-query-persist-client";
import { ApiError, NetworkError } from "@yonder/api-client";
import { afterEach, expect, test, vi } from "vitest";
import { createMemoryStorage } from "../storage/index.ts";
import { CACHE_STORAGE_KEY, CACHE_VERSION, createPersister, createQueryClient, dehydrateOptions } from "./client.ts";
import { keys } from "./keys.ts";
import { deviceTimeZone } from "./timeline-snapshot.ts";

afterEach(() => vi.useRealTimers());

test("a restored conversation list displays its cached badges but verifies unread counts on mount", async () => {
	const client = createQueryClient();
	const storage = createMemoryStorage();
	const key = keys.conversations.list();
	const list = { items: [{ id: "chat", unreadCount: 0 }] };
	client.setQueryData(key, list);
	storage.set(
		CACHE_STORAGE_KEY,
		JSON.stringify({ buster: CACHE_VERSION, timestamp: Date.now(), clientState: dehydrate(client) }),
	);
	const restored = createQueryClient();
	await persistQueryClientRestore({
		queryClient: restored,
		persister: createPersister(storage),
		buster: CACHE_VERSION,
	});
	expect(restored.getQueryState(key)).toMatchObject({ data: list, isInvalidated: true });
	expect(client.getQueryState(key)?.isInvalidated).toBe(false);
	client.clear();
	restored.clear();
});

test("does not persist private content or restore old cards and notification preferences", async () => {
	const client = createQueryClient();
	const path = "/notes/private.md";
	for (const key of [keys.memory.days(), keys.memory.files(""), keys.memory.file(path), keys.memory.revisions(path)]) {
		client.setQueryData(key, "memory data");
	}
	client.setQueryData(keys.me(), "account data");
	client.setQueryData(keys.notifications(), { content: "full", version: 1 });
	client.setQueryData(keys.memberProfile("friend"), "signed-in card");
	client.setQueryData(keys.publicMemberProfile("friend"), "public card");
	client.getMutationCache().build(
		client,
		{ mutationKey: keys.memory.all() },
		{
			context: undefined,
			data: undefined,
			error: null,
			failureCount: 0,
			failureReason: null,
			isPaused: true,
			status: "pending",
			variables: { path, content: "memory data", expectedVersion: 1 },
			submittedAt: 0,
		},
	);
	const result = dehydrate(client, dehydrateOptions);
	expect(result.queries.map(({ queryKey }) => queryKey)).toEqual([keys.me()]);
	expect(result.mutations).toEqual([]);
	const storage = createMemoryStorage();
	storage.set(
		CACHE_STORAGE_KEY,
		JSON.stringify({ buster: CACHE_VERSION, timestamp: Date.now(), clientState: dehydrate(client) }),
	);
	const restored = (await createPersister(storage).restoreClient())?.clientState.queries.map(
		({ queryKey }) => queryKey,
	);
	expect(restored).toContainEqual(keys.me());
	expect(restored).not.toContainEqual(keys.notifications());
	expect(restored).not.toContainEqual(keys.memberProfile("friend"));
	expect(restored).not.toContainEqual(keys.publicMemberProfile("friend"));
	client.clear();
});

test("excludes current and legacy meeting entry details and earlier person titles on save and restore", async () => {
	const client = createQueryClient();
	const scope = { meetingId: "meeting", personId: "person" };
	for (const key of [
		keys.memory.entry("owner", "event", scope),
		keys.memory.entry("owner", "event"),
		["meeting-entry", "owner", "2026-11-21", "event"],
		["earlier-evidence", "owner", "person", "meeting", "person", "8"],
	])
		client.setQueryData(key, "private");
	const schedule = ["earlier-evidence", "owner", "schedule", "schedule", "8"];
	client.setQueryData(schedule, "runs");
	expect(dehydrate(client, dehydrateOptions).queries.map(({ queryKey }) => queryKey)).toEqual([schedule]);
	const storage = createMemoryStorage();
	storage.set(
		CACHE_STORAGE_KEY,
		JSON.stringify({ buster: CACHE_VERSION, timestamp: Date.now(), clientState: dehydrate(client) }),
	);
	const restored = await createPersister(storage).restoreClient();
	expect(restored?.clientState.queries.map(({ queryKey }) => queryKey)).toEqual([schedule]);
	client.clear();
});

test("restores a loaded timeline page and cursor without secret entries and links", async () => {
	const client = createQueryClient();
	const storage = createMemoryStorage();
	const persister = createPersister(storage);
	const key = keys.memory.days();
	const secret = { id: "redacted", visibility: "secret", title: "secret-title", mediaCount: 1 };
	const cacheTimeZone = deviceTimeZone() ?? null;
	const safe = {
		id: "visible",
		visibility: "private",
		title: "offline-card-title",
		links: [{ entryId: secret.id, label: "secret-link-label" }],
		mediaCount: 0,
	};
	client.setQueryData(key, {
		pages: [
			{
				nextCursor: "2026-11-18",
				cacheTimeZone,
				items: [
					{
						date: "2026-11-18",
						digest: { photos: 1 },
						blocks: [
							{ type: "entry", entry: safe },
							{ type: "entry", entry: secret },
						],
					},
				],
			},
		],
		pageParams: [undefined],
	});
	await persister.persistClient({
		buster: CACHE_VERSION,
		timestamp: Date.now(),
		clientState: dehydrate(client, dehydrateOptions),
	});
	persister.flush();
	const saved = storage.get(CACHE_STORAGE_KEY);
	expect(saved).toContain("offline-card-title");
	expect(saved).not.toContain("secret-title");
	expect(saved).not.toContain("secret-link-label");
	const restored = createQueryClient();
	await persistQueryClientRestore({ queryClient: restored, persister, buster: CACHE_VERSION });
	expect(restored.getQueryData(key)).toEqual({
		pages: [
			{
				nextCursor: "2026-11-18",
				cacheTimeZone,
				items: [
					{
						date: "2026-11-18",
						digest: { photos: 0 },
						blocks: [{ type: "entry", entry: { ...safe, links: [] } }],
					},
				],
			},
		],
		pageParams: [null],
	});
	if (!saved) throw new Error("Timeline was not persisted");
	const outOfZone = JSON.parse(saved);
	outOfZone.clientState.queries[0].state.data.pages[0].cacheTimeZone =
		cacheTimeZone === "America/New_York" ? "Asia/Singapore" : "America/New_York";
	storage.set(CACHE_STORAGE_KEY, JSON.stringify(outOfZone));
	expect((await persister.restoreClient())?.clientState.queries).toEqual([]);
	client.clear();
	restored.clear();
});

test("persists grouped timeline pages without secret spans, hidden cards or their links", async () => {
	const client = createQueryClient();
	const storage = createMemoryStorage();
	const persister = createPersister(storage);
	const secret = { id: "hidden-span-id", title: "hidden-title", visibility: "secret", mediaCount: 1 };
	const child = {
		id: "visible-child",
		title: "retained-child",
		visibility: "private",
		links: [{ entryId: secret.id, label: "hidden-link" }],
		mediaCount: 0,
	};
	const parent = { ...child, id: "normal-span-id", title: "retained-span" };
	client.setQueryData(keys.memory.days(true), {
		pageParams: [undefined],
		pages: [
			{
				nextCursor: null,
				cacheTimeZone: deviceTimeZone() ?? null,
				items: [
					{
						date: "2026-11-18",
						digest: { photos: 2 },
						blocks: [
							{
								type: "stay",
								stay: { id: secret.id, title: secret.title, text: "hidden-text", entry: secret, entries: [child] },
							},
							{ type: "stay", stay: { id: parent.id, title: parent.title, entry: parent, entries: [secret] } },
						],
					},
				],
			},
		],
	});
	await persister.persistClient({
		buster: CACHE_VERSION,
		timestamp: Date.now(),
		clientState: dehydrate(client, dehydrateOptions),
	});
	persister.flush();
	const saved = storage.get(CACHE_STORAGE_KEY);
	expect(saved).toContain("retained-span");
	expect(saved).toContain("retained-child");
	expect(saved).not.toContain("hidden-");
	const restored = await persister.restoreClient();
	expect(restored?.clientState.queries[0]?.queryKey).toEqual(keys.memory.days(true));
	client.clear();
});

test("skips old connector request cards and restores current cards and their device lists", async () => {
	const client = createQueryClient();
	const legacy = keys.connectorRequest("legacy");
	const current = keys.connectorRequest("current");
	const devices = keys.connectorRequestDevices("current");
	client.setQueryData(legacy, { id: "legacy", connectorId: "local-files", state: "pending" });
	client.setQueryData(current, { id: "current", connectorIds: ["local-files"], state: "pending" });
	client.setQueryData(devices, { items: [] });

	const storage = createMemoryStorage();
	storage.set(
		CACHE_STORAGE_KEY,
		JSON.stringify({ buster: CACHE_VERSION, timestamp: Date.now(), clientState: dehydrate(client) }),
	);
	const restored = createQueryClient();
	await persistQueryClientRestore({
		queryClient: restored,
		persister: createPersister(storage),
		buster: CACHE_VERSION,
	});
	expect(restored.getQueryData(legacy)).toBeUndefined();
	expect(restored.getQueryData(current)).toEqual(client.getQueryData(current));
	expect(restored.getQueryData(devices)).toEqual(client.getQueryData(devices));
	client.clear();
	restored.clear();
});

test("coalesces a burst and keeps saving during a continuous stream", async () => {
	vi.useFakeTimers();
	const storage = createMemoryStorage();
	const set = vi.spyOn(storage, "set");
	const persister = createPersister(storage);
	const queryClient = createQueryClient();
	const unsubscribe = persistQueryClientSubscribe({ queryClient, persister, buster: CACHE_VERSION });
	for (let i = 0; i < 100; i++) queryClient.setQueryData(["me"], i);
	expect(set).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1000);
	expect(set).toHaveBeenCalledTimes(1);
	for (let i = 100; i < 125; i++) {
		queryClient.setQueryData(["me"], i);
		await vi.advanceTimersByTimeAsync(100);
	}
	expect(set).toHaveBeenCalledTimes(3);
	await vi.advanceTimersByTimeAsync(1000);
	expect(set).toHaveBeenCalledTimes(4);
	const restored = createQueryClient();
	await persistQueryClientRestore({ queryClient: restored, persister, buster: CACHE_VERSION });
	expect(restored.getQueryData(["me"])).toBe(124);
	unsubscribe();
});

test("removal cancels pending writes, and disposal flushes only once and can be reactivated", async () => {
	vi.useFakeTimers();
	const storage = createMemoryStorage();
	const set = vi.spyOn(storage, "set");
	const persister = createPersister(storage);
	const queryClient = createQueryClient();
	const unsubscribe = persistQueryClientSubscribe({ queryClient, persister, buster: CACHE_VERSION });
	queryClient.setQueryData(["me"], "old account");
	await persister.removeClient();
	await vi.advanceTimersByTimeAsync(1000);
	expect(storage.get(CACHE_STORAGE_KEY)).toBeNull();
	queryClient.setQueryData(["me"], "new account");
	await vi.advanceTimersByTimeAsync(1000);
	expect((await persister.restoreClient())?.clientState.queries[0]?.state.data).toBe("new account");
	queryClient.setQueryData(["me"], "latest");
	persister.dispose();
	expect(set).toHaveBeenCalledTimes(2);
	queryClient.setQueryData(["me"], "after unmount");
	await vi.advanceTimersByTimeAsync(1000);
	expect(set).toHaveBeenCalledTimes(2);
	persister.activate();
	queryClient.setQueryData(["me"], "remounted");
	await vi.advanceTimersByTimeAsync(1000);
	expect(set).toHaveBeenCalledTimes(3);
	expect((await persister.restoreClient())?.clientState.queries[0]?.state.data).toBe("remounted");
	unsubscribe();
});

test("discards corrupt cache and ignores failed writes", async () => {
	vi.useFakeTimers();
	const storage = createMemoryStorage();
	storage.set(CACHE_STORAGE_KEY, "{");
	const persister = createPersister(storage);
	expect(await persister.restoreClient()).toBeUndefined();
	expect(storage.get(CACHE_STORAGE_KEY)).toBeNull();
	vi.spyOn(storage, "set").mockImplementation(() => {
		throw new Error("quota");
	});
	const queryClient = createQueryClient();
	const unsubscribe = persistQueryClientSubscribe({ queryClient, persister });
	queryClient.setQueryData(["me"], "value");
	await vi.advanceTimersByTimeAsync(1000);
	expect(queryClient.getQueryData(["me"])).toBe("value");
	unsubscribe();
});

test("a failed background history fetch does not evict the last good history from disk", async () => {
	vi.useFakeTimers();
	const storage = createMemoryStorage();
	const key = keys.messages.latest("chat");
	const client = createQueryClient();
	const persister = createPersister(storage);
	const options = { queryClient: client, persister, buster: CACHE_VERSION, dehydrateOptions };
	const unsubscribe = persistQueryClientSubscribe(options);
	const data = { pages: [{ items: [{ id: "saved" }], nextCursor: null, hasMore: false }], pageParams: [null] };
	client.setQueryData(key, data);
	const lastSuccess = client.getQueryState(key)?.dataUpdatedAt;
	await vi.advanceTimersByTimeAsync(1000);
	await expect(
		client.fetchInfiniteQuery({
			queryKey: key,
			queryFn: () => Promise.reject(new NetworkError("offline")),
			retry: false,
			initialPageParam: null,
			staleTime: 0,
		}),
	).rejects.toBeInstanceOf(NetworkError);
	expect(client.getQueryState(key)?.status).toBe("error");
	await vi.advanceTimersByTimeAsync(1000);
	const restored = createQueryClient();
	await persistQueryClientRestore({ ...options, queryClient: restored });
	expect(restored.getQueryState(key)).toMatchObject({
		status: "success",
		data,
		dataUpdatedAt: lastSuccess,
		error: null,
	});
	unsubscribe();
	client.clear();
	restored.clear();
});

test("a history permission failure is not persisted as a successful history", async () => {
	const client = createQueryClient();
	const key = keys.messages.latest("chat");
	client.setQueryData(key, { pages: [], pageParams: [] });
	await expect(
		client.fetchInfiniteQuery({
			queryKey: key,
			queryFn: () => Promise.reject(new ApiError({ code: "forbidden", status: 403, message: "denied" })),
			initialPageParam: null,
			staleTime: 0,
		}),
	).rejects.toBeInstanceOf(ApiError);
	expect(dehydrate(client, dehydrateOptions).queries).toEqual([]);
	client.clear();
});
