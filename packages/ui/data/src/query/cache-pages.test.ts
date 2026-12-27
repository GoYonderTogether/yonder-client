import { dehydrate, type QueryClient } from "@tanstack/react-query";
import { persistQueryClientRestore } from "@tanstack/react-query-persist-client";
import { expect, test, vi } from "vitest";
import { createBrowserStorage, createMemoryStorage } from "../storage/index.ts";
import {
	CACHE_MAX_AGE_MS,
	CACHE_STORAGE_KEY,
	CACHE_VERSION,
	clearQueryCache,
	createPersister,
	createQueryClient,
	dehydrateOptions,
} from "./client.ts";
import { keys } from "./keys.ts";

const latest = keys.messages.latest;
const pageKeys = (store: ReturnType<typeof createMemoryStorage>) => store.keys?.(`${CACHE_STORAGE_KEY}.page.`) ?? [];
const state = (client: QueryClient, timestamp = Date.now()) => ({
	buster: CACHE_VERSION,
	timestamp,
	clientState: dehydrate(client, dehydrateOptions),
});
function page(conversationId: string, body: string, fields = {}) {
	return {
		pages: [{ items: [{ conversationId, id: "server", body, ...fields }], nextCursor: "older", hasMore: true }],
		pageParams: [null],
	};
}
function populate(client: QueryClient, count = 3) {
	client.setQueryData(keys.me(), { member: { id: "a" } });
	for (let i = 0; i < count; i++) {
		client.setQueryData(latest(String(i)), page(String(i), "x".repeat(8000) + i));
	}
}
function persist(client: QueryClient, persister: ReturnType<typeof createPersister>) {
	persister.persistClient(state(client));
	persister.flush();
}

test("a single edit rewrites one server chat plus a small root, with its own history and no lost neighbours", async () => {
	const store = createMemoryStorage();
	const client = createQueryClient();
	const persister = createPersister(store);
	populate(client, 60);
	const old = client.getQueryData<ReturnType<typeof page>>(latest("0"))?.pages[0]?.items[0];
	if (!old) throw Error("missing test message");
	const read = vi.fn(() => "server");
	Object.defineProperty(old, "id", { get: read });
	persist(client, persister);
	expect(read).toHaveBeenCalled();
	read.mockClear();
	const writes = vi.spyOn(store, "set");
	client.setQueryData(latest("59"), page("59", "updated"));
	persist(client, persister);
	expect(read).not.toHaveBeenCalled();
	expect(writes).toHaveBeenCalledTimes(2);
	expect(writes.mock.calls[1]?.[0]).toBe(CACHE_STORAGE_KEY);
	expect(writes.mock.calls.reduce((sum, [, value]) => sum + value.length, 0)).toBeLessThan(8000);
	expect(pageKeys(store)).toHaveLength(60);
	writes.mockClear();
	const reader = createPersister(store);
	const reopened = await reader.restoreClient();
	expect(reopened?.clientState.queries.map(({ state }) => state.data)).toEqual(
		state(client).clientState.queries.map(({ state }) => state.data),
	);
	expect(writes).not.toHaveBeenCalled();
	client.clear();
});

test("a legacy cache larger than half the available space can still update offline and lose stale messages", async () => {
	const client = createQueryClient();
	populate(client, 60);
	const raw = JSON.stringify(state(client));
	const root = `yonder.${CACHE_STORAGE_KEY}`;
	const values = new Map([
		[root, raw],
		["unrelated", "other app"],
	]);
	const quota = raw.length * 1.5;
	const write = vi.fn((key: string, value: string) => {
		const used = [...values.values()].reduce((sum, v) => sum + v.length, 0);
		if (used - (values.get(key)?.length ?? 0) + value.length > quota) throw new Error("quota");
		values.set(key, value);
	});
	const store = createBrowserStorage({
		get length() {
			return values.size;
		},
		key: (i) => [...values.keys()][i] ?? null,
		getItem: (key) => values.get(key) ?? null,
		setItem: write,
		removeItem: (key) => values.delete(key),
	});
	const reader = createPersister(store);
	expect((await reader.restoreClient())?.clientState.queries).toHaveLength(61);
	expect(values.get(root)).toBe(raw);
	expect(values.size).toBe(2);
	write.mockClear();
	client.setQueryData(latest("1"), page("1", "draft", { pending: true }));
	persist(client, reader);
	client.removeQueries({ queryKey: latest("2") });
	persist(client, reader);
	expect(write.mock.calls.map(([key]) => key)).toEqual([root, root]);
	const next = createQueryClient();
	await persistQueryClientRestore({ queryClient: next, persister: createPersister(store), buster: CACHE_VERSION });
	expect(next.getQueryData(latest("1"))).toEqual(client.getQueryData(latest("1")));
	expect(next.getQueryData(latest("2"))).toBeUndefined();
	clearQueryCache(store);
	expect([...values.keys()]).toEqual(["unrelated"]);
	next.clear();
	client.clear();
});

test("a v4 upgrade preserves expiry and every local page for rollback; a second launch writes nothing", async () => {
	const store = createMemoryStorage();
	const client = createQueryClient();
	populate(client);
	for (const id of ["pending", "sendFailed", "queuedLocally", "recordingSync", "temporary"]) {
		client.setQueryData(latest(id), page(id, "unique", id === "temporary" ? { id: "temp_draft" } : { [id]: true }));
	}
	const timestamp = Date.now() - 6000;
	store.set(CACHE_STORAGE_KEY, JSON.stringify(state(client, timestamp)));
	store.set(`${CACHE_STORAGE_KEY}.page.orphan`, "interrupted");
	const upgraded = await createPersister(store).restoreClient();
	expect(upgraded?.timestamp).toBe(timestamp);
	expect(pageKeys(store)).toHaveLength(3);
	expect(store.get(`${CACHE_STORAGE_KEY}.page.orphan`)).toBeNull();
	const rollback = createQueryClient();
	const root = JSON.parse(store.get(CACHE_STORAGE_KEY) ?? "");
	expect(root.timestamp).toBe(timestamp);
	await persistQueryClientRestore({
		queryClient: rollback,
		buster: CACHE_VERSION,
		persister: {
			restoreClient: () => root,
			persistClient: vi.fn(),
			removeClient: vi.fn(),
		},
	});
	for (const id of ["pending", "sendFailed", "queuedLocally", "recordingSync", "temporary"]) {
		expect(rollback.getQueryData(latest(id))).toEqual(client.getQueryData(latest(id)));
	}
	const writes = vi.spyOn(store, "set");
	expect(await createPersister(store).restoreClient()).toEqual(upgraded);
	expect(writes).not.toHaveBeenCalled();
	rollback.clear();
	client.clear();
});

test.each(["throw", "silent"])(
	"quota during conversion (%s) falls back once and keeps saving the existing format",
	async (failure) => {
		const store = createMemoryStorage();
		const client = createQueryClient();
		populate(client);
		const raw = JSON.stringify(state(client));
		store.set(CACHE_STORAGE_KEY, raw);
		const set = store.set;
		let attempts = 0;
		vi.spyOn(store, "set").mockImplementation((key, value) => {
			if (key !== CACHE_STORAGE_KEY && ++attempts === 2) {
				if (failure === "throw") throw new Error("quota");
				return;
			}
			set(key, value);
		});
		const persister = createPersister(store);
		expect((await persister.restoreClient())?.clientState.queries).toHaveLength(4);
		expect(pageKeys(store)).toHaveLength(0);
		expect(store.get(CACHE_STORAGE_KEY)).toBe(raw);
		client.setQueryData(latest("2"), page("2", "not sent", { pending: true }));
		persist(client, persister);
		client.removeQueries({ queryKey: latest("1") });
		persist(client, persister);
		expect(attempts).toBe(2);
		expect(store.get(CACHE_STORAGE_KEY)).toContain("not sent");
		expect(store.get(CACHE_STORAGE_KEY)).not.toContain('["messages","1","latest"]');
		client.clear();
	},
);

test.each(["page", "root"])(
	"a failed %s update leaves the prior commit intact; retry removes the old body",
	async (phase) => {
		const store = createMemoryStorage();
		const client = createQueryClient();
		populate(client);
		client.setQueryData(latest("1"), page("1", "before"));
		const persister = createPersister(store);
		persist(client, persister);
		const before = store.get(CACHE_STORAGE_KEY);
		const prior = pageKeys(store);
		const set = store.set;
		const write = vi.spyOn(store, "set").mockImplementation((key, value) => {
			if ((phase === "root") !== (key === CACHE_STORAGE_KEY)) set(key, value);
		});
		client.setQueryData(latest("1"), page("1", "", { recalled: { by: "a" } }));
		persist(client, persister);
		expect(store.get(CACHE_STORAGE_KEY)).toBe(before);
		expect(pageKeys(store)).toEqual(prior);
		write.mockRestore();
		persist(client, persister);
		expect(pageKeys(store)).toHaveLength(3);
		for (const key of pageKeys(store)) expect(store.get(key)).not.toContain("before");
		const restored = createQueryClient();
		await persistQueryClientRestore({
			queryClient: restored,
			persister: createPersister(store),
			buster: CACHE_VERSION,
		});
		expect(restored.getQueryData(latest("1"))).toEqual(client.getQueryData(latest("1")));
		client.removeQueries({ queryKey: latest("1") });
		persist(client, persister);
		expect(pageKeys(store)).toHaveLength(2);
		client.removeQueries({ queryKey: latest("0") });
		persist(client, persister);
		expect(pageKeys(store)).toHaveLength(0);
		expect(store.get(CACHE_STORAGE_KEY)).toContain('["messages","2","latest"]');
		client.clear();
		restored.clear();
	},
);

test("a superseded tab cannot stage, resurrect or clear a newer root; explicit reset permits a new session", async () => {
	const store = createMemoryStorage();
	const client = createQueryClient();
	populate(client);
	const active = createPersister(store);
	persist(client, active);
	const stale = createPersister(store);
	await stale.restoreClient();
	client.setQueryData(latest("1"), page("1", "updated"));
	persist(client, active);
	const writes = vi.spyOn(store, "set");
	client.setQueryData(latest("1"), page("1", "stale"));
	persist(client, stale);
	await stale.removeClient();
	expect(writes).not.toHaveBeenCalled();
	expect(pageKeys(store)).toHaveLength(3);
	active.resetSession();
	expect(pageKeys(store)).toHaveLength(0);
	expect(store.get(CACHE_STORAGE_KEY)).toBeNull();
	persist(client, stale);
	expect(writes).not.toHaveBeenCalled();
	client.clear();
	client.setQueryData(keys.me(), { member: { id: "b" } });
	persist(client, active);
	await stale.removeClient();
	expect(store.get(CACHE_STORAGE_KEY)).toContain('"id":"b"');
	client.clear();
});

test("missing, corrupt, mismatched and cross-account pages cannot poison local data or other keys", async () => {
	const store = createMemoryStorage();
	const client = createQueryClient();
	populate(client, 6);
	client.setQueryData(latest("local"), page("local", "draft", { sendFailed: true }));
	persist(client, createPersister(store));
	const [missing, corrupt, wrong, other] = pageKeys(store);
	if (!missing || !corrupt || !wrong || !other) throw Error("missing test pages");
	store.set("other", "unrelated");
	store.remove(missing);
	store.set(corrupt, "{");
	store.set(wrong, store.get(other) ?? "");
	store.set(other, JSON.stringify({ ...JSON.parse(store.get(other) ?? ""), owner: "b" }));
	const restored = createQueryClient();
	const reader = createPersister(store);
	await persistQueryClientRestore({ queryClient: restored, persister: reader, buster: CACHE_VERSION });
	for (let i = 0; i < 4; i++) expect(restored.getQueryData(latest(String(i)))).toBeUndefined();
	for (const id of ["4", "5", "local"])
		expect(restored.getQueryData(latest(id))).toEqual(client.getQueryData(latest(id)));
	expect(pageKeys(store)).toHaveLength(2);
	clearQueryCache(store);
	expect(store.keys?.("")).toEqual(["other"]);
	client.clear();
	restored.clear();
});

test("expired roots and their server pages are removed together", async () => {
	const store = createMemoryStorage();
	const client = createQueryClient();
	populate(client);
	const writer = createPersister(store);
	writer.persistClient(state(client, Date.now() - CACHE_MAX_AGE_MS - 1));
	writer.flush();
	expect(pageKeys(store)).toHaveLength(3);
	client.clear();
	await persistQueryClientRestore({ queryClient: client, persister: createPersister(store), buster: CACHE_VERSION });
	expect(store.get(CACHE_STORAGE_KEY)).toBeNull();
	expect(pageKeys(store)).toHaveLength(0);
});

test("an unreadable root or page cannot trigger orphan removal or a partial rewrite", async () => {
	const store = createMemoryStorage();
	const client = createQueryClient();
	populate(client);
	persist(client, createPersister(store));
	const root = store.get(CACHE_STORAGE_KEY);
	const pages = pageKeys(store);
	for (const blocked of [CACHE_STORAGE_KEY, pages[0]]) {
		const reader = createPersister({ ...store, get: (key) => (key === blocked ? null : store.get(key)) });
		await reader.restoreClient();
		client.removeQueries({ queryKey: latest("0") });
		persist(client, reader);
		expect(store.get(CACHE_STORAGE_KEY)).toBe(root);
		expect(pageKeys(store)).toEqual(pages);
	}
	expect((await createPersister(store).restoreClient())?.clientState.queries).toHaveLength(4);
	client.clear();
});
