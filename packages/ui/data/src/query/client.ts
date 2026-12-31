/**
 * The query cache, with persistence to the storage adapter (08 第二节第 2 层).
 *
 * The rules that matter for this slice:
 *
 * - `me` is restored from storage on start, so the shell paints the name and avatar before the
 *   network answers, and revalidates in the background (08 第十二节).
 * - Retries are for network failures only. A business error (a wrong code) is not retried.
 * - Signing out clears memory, storage and the cache together (08 第十节).
 */
import {
	type DehydrateOptions,
	defaultShouldDehydrateMutation,
	defaultShouldDehydrateQuery,
	type InfiniteData,
	onlineManager,
	type Query,
	QueryClient,
	replaceEqualDeep,
} from "@tanstack/react-query";
import type { PersistedClient, Persister } from "@tanstack/react-query-persist-client";
import { ApiError, NetworkError } from "@yonder/api-client";
import type { ConnectorRequestView, MeResponse, MessagePage, QuotaResponse } from "@yonder/protocol";
import type { CachedMessage } from "../realtime/cached-message.ts";
import { deviceTimeZone, entrySnapshot, timelineSnapshot } from "./timeline-snapshot.ts";

export const CACHE_STORAGE_KEY = "yonder.query-cache";
export const CACHE_VERSION = "4";
export const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const isMessageHistory = (key: readonly unknown[]) => key[0] === "messages" && key.length === 3 && key[2] === "latest";
const isItemList = (key: readonly unknown[]) => key[0] === "items" && key[1] === "list" && key.length === 3;
const isBalance = (key: readonly unknown[]) => key[0] === "quota" && key.length === 1;
const isLiveScene = (key: readonly unknown[]) => key[0] === "meetings" && key[1] === "live-scene";
const isMeetingEvidence = (key: readonly unknown[]) =>
	key[0] === "meeting-entry" || (key[0] === "earlier-evidence" && key[2] === "person");
const isTimeline = (key: readonly unknown[]) =>
	key[0] === "memory" && key[1] === "days" && (key.length === 2 || (key.length === 3 && key[2] === "spans"));

export const dehydrateOptions: DehydrateOptions = {
	// Persist the paged timeline only after removing secret entries. File bodies and revocable cards stay in memory.
	shouldDehydrateQuery: (query) =>
		!isMeetingEvidence(query.queryKey) &&
		!isLiveScene(query.queryKey) &&
		!(query.queryKey[0] === "items" && query.queryKey[1] === "active-subtasks") &&
		(query.queryKey[0] !== "memory" || (isTimeline(query.queryKey) && !!timelineSnapshot(query.state.data))) &&
		![
			"custom-connector-details",
			"contact-search",
			"channel-messages",
			"channel-conversations",
			"member-profile",
			"notifications",
			"agent-card",
			"inspiration",
			"bot-status",
			"bot-soul",
			"provider-device-endpoints",
			"storage-quota",
			"update-channel",
		].includes(String(query.queryKey[0])) &&
		(defaultShouldDehydrateQuery(query) ||
			(isMessageHistory(query.queryKey) &&
				query.state.data !== undefined &&
				(query.state.error instanceof NetworkError ||
					(query.state.error instanceof ApiError && query.state.error.status >= 500)))),
	shouldDehydrateMutation: (mutation) =>
		!["memory", "agent-card"].includes(String(mutation.options.mutationKey?.[0])) &&
		defaultShouldDehydrateMutation(mutation),
};

/** What the persister needs: a string store. `Storage` from `../storage` satisfies it. */
export interface KeyValueStore {
	get(key: string): string | null;
	set(key: string, value: string): void;
	remove(key: string): void;
	keys?(prefix: string): string[];
}

export function createQueryClient(): QueryClient {
	const client = new QueryClient({
		defaultOptions: {
			queries: {
				// The interface paints from cache first and revalidates in the background.
				staleTime: 60_000,
				gcTime: CACHE_MAX_AGE_MS,
				refetchOnWindowFocus: false,
				retry: (failureCount, error) => {
					if (error instanceof ApiError) return false;
					if (error instanceof NetworkError) return failureCount < 2;
					return false;
				},
			},
			mutations: { retry: false },
		},
	});
	releaseInactiveHistory(client);
	return client;
}

type SnapshotQuery = PersistedClient["clientState"]["queries"][number];

const MESSAGE_WINDOW = 30;
const messageWindows = new WeakMap<MessagePage, MessagePage>();
const localRow = (item: CachedMessage) =>
	item.id.startsWith("temp_") || item.pending || item.sendFailed || item.queuedLocally || item.recordingSync;

// Realtime appends to page zero, including late edits to old messages. Find the latest server
// window without sorting the full history. On an ordered page only the last 30 enter the buffer.
function messageWindow(page: MessagePage): MessagePage {
	if (!Array.isArray(page?.items) || page.items.length <= MESSAGE_WINDOW) return page;
	const cached = messageWindows.get(page);
	if (cached) return cached;
	const latest: string[] = [];
	for (let i = page.items.length - 1; i >= 0; i--) {
		const item = page.items[i];
		if (typeof item?.id !== "string" || !item.id) return page;
		if (localRow(item)) continue;
		if (typeof item.createdAt !== "string" || !item.createdAt) return page;
		let index = latest.length;
		while (index && (latest[index - 1] ?? "") < item.createdAt) index--;
		if (index >= MESSAGE_WINDOW) continue;
		latest.splice(index, 0, item.createdAt);
		if (latest.length > MESSAGE_WINDOW) latest.pop();
	}
	const oldest = latest[MESSAGE_WINDOW - 1];
	if (!oldest) return page;
	// The backwards cursor is the oldest retained server id. Keep the entire boundary
	// millisecond because the server can distinguish timestamps finer than the wire format.
	const items = page.items.filter((item) => localRow(item) || item.createdAt >= oldest);
	const anchor = items.find((item) => !localRow(item) && item.createdAt === oldest);
	if (!anchor || items.length === page.items.length) return page;
	const result = { ...page, items, nextCursor: anchor.id, hasMore: true };
	messageWindows.set(page, result);
	return result;
}

const HISTORY_GRACE_MS = 5 * 60_000;

function releaseInactiveHistory(client: QueryClient) {
	// Only histories that actually lost their last observer qualify. A null entry means the
	// conversation remains inactive and a later burst can start a new grace period.
	const inactive = new WeakMap<Query, (() => void) | null>();
	const release = (query: Query) => {
		if (!inactive.has(query) || query.getObserversCount()) return;
		if (!onlineManager.isOnline()) {
			const stop = onlineManager.subscribe((online) => {
				if (!online) return;
				stop();
				release(query);
			});
			inactive.set(query, stop);
			return;
		}
		// The manager defaults to online, even when the browser started offline. It won't
		// notify on true -> true. Wait for the browser itself without re-entering the manager.
		if (typeof window !== "undefined" && window.navigator.onLine === false) {
			const ready = () => {
				if (window.navigator.onLine === false) return;
				window.removeEventListener("online", ready);
				release(query);
			};
			window.addEventListener("online", ready);
			inactive.set(query, () => window.removeEventListener("online", ready));
			return;
		}
		const { data, dataUpdatedAt, status, fetchStatus } = query.state;
		const history = data as InfiniteData<MessagePage> | undefined;
		const first = history?.pages[0];
		if (status === "success" && fetchStatus === "idle" && first) {
			const page = messageWindow(first);
			if (history.pages.length > 1 || page !== first) {
				// Update the cancellation fallback too, without restarting the query's GC clock.
				query.setData(
					{ pages: [page], pageParams: [history.pageParams[0]] },
					{ manual: true, updatedAt: dataUpdatedAt },
				);
				query.invalidate();
			}
		}
		if (inactive.has(query)) inactive.set(query, null);
	};
	client.getQueryCache().subscribe(({ query, type }) => {
		if (!isMessageHistory(query.queryKey)) return;
		if (type === "observerAdded" || type === "removed") {
			inactive.get(query)?.();
			inactive.delete(query);
			return;
		}
		if (type === "observerRemoved" && !query.getObserversCount()) inactive.set(query, null);
		if ((type !== "observerRemoved" && type !== "updated") || inactive.get(query) !== null) return;
		const history = query.state.data as InfiniteData<MessagePage> | undefined;
		if (query.state.fetchStatus !== "idle" || !history?.pages.length) return;
		if (history.pages.length === 1 && (history.pages[0]?.items.length ?? 0) <= MESSAGE_WINDOW) return;
		const timer = setTimeout(release, HISTORY_GRACE_MS, query);
		inactive.set(query, () => clearTimeout(timer));
	});
}

function snapshot(query: SnapshotQuery): SnapshotQuery[] {
	if (isLiveScene(query.queryKey)) return [];
	// Keep offline balances and chat badges visible, but verify both before using them on a new launch.
	if (isBalance(query.queryKey) || (query.queryKey[0] === "conversations" && query.queryKey[1] === "list"))
		return [{ ...query, state: { ...query.state, isInvalidated: true } }];
	if (isTimeline(query.queryKey)) {
		const data = timelineSnapshot(query.state.data);
		if (!data || data.pages.some((page) => page.cacheTimeZone !== (deviceTimeZone() ?? null))) return [];
		const safe = entrySnapshot(data);
		return safe.pages.length ? [{ ...query, state: { ...query.state, data: safe } }] : [];
	}
	const messages = isMessageHistory(query.queryKey);
	if (!messages && !isItemList(query.queryKey)) return [query];
	const state = { ...query.state };
	// Page zero owns the cursor for older items and, in chat, outbox rows. Never trim live pages.
	const history = state.data as { pages: unknown[]; pageParams: unknown[] } | undefined;
	if (Array.isArray(history?.pages) && history.pages.length && Array.isArray(history.pageParams)) {
		// JSON restores the initial undefined cursor as null. Match it before comparing snapshots.
		const first = history.pages[0];
		state.data = {
			pages: [messages ? messageWindow(first as MessagePage) : first],
			pageParams: [history.pageParams[0] ?? null],
		};
	}
	// A failed refresh still holds the last good history. Restore it without the failed request state.
	if (messages && state.status === "error" && state.data !== undefined) {
		return [
			{
				...query,
				state: {
					...state,
					status: "success",
					error: null,
					errorUpdatedAt: 0,
					errorUpdateCount: 0,
					fetchFailureCount: 0,
					fetchFailureReason: null,
					fetchStatus: "idle",
					isInvalidated: true,
				},
			},
		];
	}
	return [{ ...query, state }];
}

// Spending counters ride the next write. Keep grants, reset cards, policy and transitions into
// or out of exhaustion durable, since they control the actions available after restart.
function quotaPolicy(data: unknown) {
	if (!data || typeof data !== "object") return data;
	const { balance: _balance, used: _used, pools, ...policy } = data as QuotaResponse;
	return {
		...policy,
		pools: Object.fromEntries(
			Object.entries(pools ?? {}).map(([key, pool]) => [
				key,
				{ granted: pool.granted, daily: pool.daily?.granted, exhausted: pool.remaining <= 0 },
			]),
		),
	};
}

// Fetch timestamps and counters change even on identical polls. Only renew an unchanged cache
// halfway through its lifetime so a long-running session can still restart offline.
function unchanged(previous: PersistedClient, next: PersistedClient) {
	if (next.buster !== previous.buster || next.timestamp - previous.timestamp >= CACHE_MAX_AGE_MS / 2) return false;
	const { queries, mutations } = previous.clientState;
	return (
		queries.length === next.clientState.queries.length &&
		replaceEqualDeep(mutations, next.clientState.mutations) === mutations &&
		queries.every(({ queryKey, queryHash, state }, index) => {
			const current = next.clientState.queries[index];
			if (current?.queryHash !== queryHash || state.isInvalidated !== current.state.isInvalidated) return false;
			if (state.data === current.state.data) return true;
			if (isBalance(queryKey)) {
				const policy = quotaPolicy(state.data);
				return replaceEqualDeep(policy, quotaPolicy(current.state.data)) === policy;
			}
			return replaceEqualDeep(state.data, current.state.data) === state.data;
		})
	);
}

// Keep v4 readable by older builds. Only server-backed histories may live outside the root:
// a downgrade can fetch those again, but must still find the outbox and its complete page.
const PAGE_PREFIX = `${CACHE_STORAGE_KEY}.page.`;
type PageReference = [index: number, conversation: string, id: string];
type PageRecord = { owner: string | null; query: SnapshotQuery };
type SavedPages = Map<string, PageRecord & { id: string }>;

function ownerOf(queries: SnapshotQuery[]) {
	const me = queries.find(({ queryKey }) => queryKey.length === 1 && queryKey[0] === "me")?.state.data as
		| MeResponse
		| undefined;
	return me?.member?.id ?? null;
}

function serverHistory(query: SnapshotQuery, conversation: string) {
	const data = query.state.data as InfiniteData<MessagePage> | undefined;
	const items = data?.pages?.[0]?.items;
	return (
		isMessageHistory(query.queryKey) &&
		query.queryKey[1] === conversation &&
		query.state.status === "success" &&
		Array.isArray(data?.pages) &&
		data.pages.length === 1 &&
		Array.isArray(data.pageParams) &&
		data.pageParams.length === 1 &&
		Array.isArray(items) &&
		items.length > 0 &&
		items.every((item) => typeof item?.id === "string" && item.conversationId === conversation && !localRow(item))
	);
}

// Use only our own keys, never arbitrary strings supplied by a corrupt index.
function sweepPages(store: KeyValueStore, pages: SavedPages) {
	const keep = new Set(Array.from(pages.values(), ({ id }) => PAGE_PREFIX + id));
	for (const key of store.keys?.(PAGE_PREFIX) ?? []) {
		if (key.startsWith(PAGE_PREFIX) && !keep.has(key)) store.remove(key);
	}
}

export function clearQueryCache(store: KeyValueStore) {
	store.remove(CACHE_STORAGE_KEY);
	if (store.get(CACHE_STORAGE_KEY) === null) sweepPages(store, new Map());
}

// Browser adapters also return null on access errors. A listed but unreadable record
// is not a deletion: keep the committed snapshot intact until a later launch.
function readRecord(store: KeyValueStore, key: string) {
	try {
		const raw = store.get(key);
		return raw === null && store.keys?.(key).includes(key) ? undefined : raw;
	} catch {
		return undefined;
	}
}

function writeVerified(store: KeyValueStore, key: string, encoded: string) {
	try {
		store.set(key, encoded);
		return store.get(key) === encoded;
	} catch {
		// A locked or full store may throw instead of silently declining a write.
		return false;
	}
}

function loadPages(store: KeyValueStore, client: PersistedClient & { chatPages?: PageReference[] }) {
	const pages: SavedPages = new Map();
	let complete = true;
	const queries = client.clientState.queries;
	const owner = ownerOf(queries);
	const present = new Set(queries.filter((q) => isMessageHistory(q.queryKey)).map((q) => q.queryKey[1]));
	for (const ref of Array.isArray(client.chatPages) ? client.chatPages : []) {
		if (!Array.isArray(ref)) continue;
		const [index, conversation, id] = ref;
		if (
			!Number.isSafeInteger(index) ||
			index < 0 ||
			typeof conversation !== "string" ||
			present.has(conversation) ||
			typeof id !== "string"
		)
			continue;
		try {
			const raw = readRecord(store, PAGE_PREFIX + id);
			if (raw === undefined) complete = false;
			if (!raw) continue;
			const record = JSON.parse(raw) as PageRecord;
			const { query } = record;
			if (
				record.owner !== owner ||
				query.queryHash !== JSON.stringify(query.queryKey) ||
				!serverHistory(query, conversation)
			)
				continue;
			queries.splice(index, 0, query);
			present.add(conversation);
			pages.set(conversation, { id, owner, query });
		} catch {
			// Missing or damaged server data must not discard other chats or local messages.
		}
	}
	delete client.chatPages;
	return complete ? pages : undefined;
}

/** A persister over a key-value store, so the web (localStorage) and a shell (its own store) share one shape. */
export function createPersister(
	store: KeyValueStore,
): Persister & { activate(): void; dispose(pending?: "flush" | "discard"): void; flush(): void; resetSession(): void } {
	let pending: PersistedClient | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let active = true;
	const cancel = () => {
		clearTimeout(timer);
		timer = undefined;
		pending = undefined;
	};
	let previous: PersistedClient | undefined;
	let committed: string | null | undefined = null;
	let pages: SavedPages = new Map();
	let split = !!store.keys && typeof globalThis.crypto?.randomUUID === "function";
	const resetSession = () => {
		previous = undefined;
		cancel();
		clearQueryCache(store);
		pages.clear();
		committed = null;
	};
	const save = (client: PersistedClient) => {
		if (committed === undefined || readRecord(store, CACHE_STORAGE_KEY) !== committed) return;
		const { queries } = client.clientState;
		const savePages = split && queries.filter((q) => isMessageHistory(q.queryKey)).length > 1;
		const owner = ownerOf(queries);
		const inline: SnapshotQuery[] = [];
		const refs: PageReference[] = [];
		const next: SavedPages = new Map();
		const staged: string[] = [];
		let publishing = false;
		try {
			for (const [index, query] of queries.entries()) {
				const conversation = savePages && isMessageHistory(query.queryKey) && query.queryKey[1];
				if (typeof conversation !== "string") {
					inline.push(query);
					continue;
				}
				const prior = pages.get(conversation);
				let id: string;
				if (
					!prior ||
					prior.owner !== owner ||
					prior.query.state.isInvalidated !== query.state.isInvalidated ||
					replaceEqualDeep(prior.query.state.data, query.state.data) !== prior.query.state.data
				) {
					if (!serverHistory(query, conversation)) {
						inline.push(query);
						continue;
					}
					id = crypto.randomUUID();
					const key = PAGE_PREFIX + id;
					const encoded = JSON.stringify({ owner, query });
					staged.push(key);
					if (!writeVerified(store, key, encoded)) {
						if (pages.size) return;
						// A legacy snapshot can fit on its own without enough room for a second copy.
						// Roll back the attempt and keep updating the original format until restart.
						split = false;
						for (const key of staged) store.remove(key);
						staged.length = 0;
						next.clear();
						refs.length = 0;
						break;
					}
				} else id = prior.id;
				next.set(conversation, { id, owner, query });
				refs.push([index, conversation, id]);
			}
			const encoded = JSON.stringify(
				refs.length
					? {
							...client,
							clientState: { ...client.clientState, queries: inline },
							chatPages: refs,
						}
					: client,
			);
			// Immutable pages first, the root last. Do not republish a superseded tab's snapshot.
			if (staged.length && store.get(CACHE_STORAGE_KEY) !== committed) return;
			if (committed !== encoded) {
				publishing = true;
				if (!writeVerified(store, CACHE_STORAGE_KEY, encoded)) return;
			}
			staged.length = 0;
			const old = pages;
			pages = next;
			committed = encoded;
			previous = client;
			for (const [conversation, { id }] of old) {
				if (next.get(conversation)?.id !== id) store.remove(PAGE_PREFIX + id);
			}
		} finally {
			if (staged.length && (!publishing || readRecord(store, CACHE_STORAGE_KEY) === committed)) {
				for (const key of staged) store.remove(key);
			}
		}
	};
	const flush = () => {
		const client = pending;
		cancel();
		if (!client) return;
		try {
			const next = {
				...client,
				clientState: { ...client.clientState, queries: client.clientState.queries.flatMap(snapshot) },
			};
			if (!previous || !unchanged(previous, next)) save(next);
		} catch {
			// Cache persistence is optional; keep the live query cache usable.
		}
	};
	return {
		persistClient: (client: PersistedClient) => {
			if (!active) return;
			pending = client;
			if (timer === undefined) timer = setTimeout(flush, 1000);
		},
		restoreClient: async () => {
			const raw = readRecord(store, CACHE_STORAGE_KEY);
			committed = raw;
			if (!raw) {
				if (raw === null) sweepPages(store, new Map());
				return undefined;
			}
			try {
				const client = JSON.parse(raw) as PersistedClient;
				const loaded = loadPages(store, client);
				if (!loaded) committed = undefined;
				else pages = loaded;
				if (store.get(CACHE_STORAGE_KEY) !== raw) return undefined;
				client.clientState.queries = client.clientState.queries.flatMap(snapshot).filter(({ queryKey, state }) => {
					if (["member-profile", "social-library", "agent-card", "notifications"].includes(String(queryKey[0])))
						return false;
					if (isMeetingEvidence(queryKey) || (queryKey[0] === "memory" && !isTimeline(queryKey))) return false;
					if (queryKey[0] !== "connector-request" || queryKey.length !== 2) return true;
					// Legacy cards held one connectorId. Reload the current scopes before offering consent.
					const request = state.data as Partial<ConnectorRequestView> | undefined;
					return Array.isArray(request?.connectorIds);
				});
				client.clientState.mutations = client.clientState.mutations.filter(
					({ mutationKey }) => mutationKey?.[0] !== "agent-card",
				);
				// Upgrade in place on the first offline launch, preserving the original expiry.
				if (loaded && client.buster === CACHE_VERSION && Date.now() - client.timestamp <= CACHE_MAX_AGE_MS) {
					try {
						sweepPages(store, pages);
						save(client);
					} catch {
						// A failed migration write must not discard a readable offline snapshot.
					}
				}
				return client;
			} catch {
				// A corrupt blob is dropped, not repaired: a broken cache must not block a start.
				if (store.get(CACHE_STORAGE_KEY) === raw) resetSession();
				return undefined;
			}
		},
		removeClient: async () => {
			cancel();
			if (store.get(CACHE_STORAGE_KEY) === committed) resetSession();
		},
		resetSession,
		flush,
		activate: () => {
			active = true;
		},
		dispose: (pending = "flush") => {
			active = false;
			if (pending === "discard") cancel();
			else flush();
		},
	};
}
