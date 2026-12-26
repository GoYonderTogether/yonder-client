import { dehydrate, InfiniteQueryObserver, QueryObserver } from "@tanstack/react-query";
import { persistQueryClientRestore, persistQueryClientSubscribe } from "@tanstack/react-query-persist-client";
import { afterEach, expect, test, vi } from "vitest";
import { createMemoryStorage } from "../storage/index.ts";
import { CACHE_STORAGE_KEY, CACHE_VERSION, createPersister, createQueryClient, dehydrateOptions } from "./client.ts";
import { keys } from "./keys.ts";

afterEach(() => vi.useRealTimers());

const newest = { items: [{ id: "current" }], nextCursor: "older" };
const older = { items: [{ id: "past" }], nextCursor: null };
const list = keys.items.list(null);
const quota = (balance: number) => ({
	balance,
	used: 100 - balance,
	granted: 100,
	cycle: { start: "today", resetsAt: "tomorrow" },
	configVersion: 1,
	pools: {
		main: {
			granted: 100,
			used: 100 - balance,
			remaining: balance,
			remainingPercent: balance,
			daily: { granted: 90, used: 100 - balance, remaining: balance - 10, extraRemaining: 10 },
		},
	},
});

function legacyCache() {
	const client = createQueryClient();
	client.setQueryData(list, { pages: [newest, older], pageParams: [undefined, "older"] });
	client.setQueryData(keys.items.list("bot"), { pages: [older], pageParams: [undefined] });
	client.setQueryData(keys.items.detail("past"), { id: "past" });
	client.setQueryData(keys.quota(), quota(90));
	const timestamp = Date.now() - 1000;
	const raw = JSON.stringify({ buster: "4", timestamp, clientState: dehydrate(client) });
	const storage = createMemoryStorage();
	storage.set(CACHE_STORAGE_KEY, raw);
	client.clear();
	return { storage, timestamp, raw };
}

test("upgrades item lists once, retaining each first cursor and keeping fetched pages live", async () => {
	const { storage, timestamp } = legacyCache();
	const writes = vi.spyOn(storage, "set");
	for (let launch = 0; launch < 2; launch++) {
		const queryClient = createQueryClient();
		const persister = createPersister(storage);
		const options = { queryClient, persister, buster: CACHE_VERSION, dehydrateOptions };
		await persistQueryClientRestore(options);
		expect(JSON.parse(storage.get(CACHE_STORAGE_KEY) ?? "").timestamp).toBe(timestamp);
		expect(queryClient.getQueryData(list)).toEqual({ pages: [newest], pageParams: [null] });
		expect(queryClient.getQueryData(keys.items.list("bot"))).toEqual({ pages: [older], pageParams: [null] });
		expect(queryClient.getQueryData(keys.items.detail("past"))).toEqual({ id: "past" });
		const unsubscribe = persistQueryClientSubscribe(options);
		const load = vi.fn(async (_cursor: string | undefined) => older);
		const observer = new InfiniteQueryObserver(queryClient, {
			queryKey: list,
			initialPageParam: undefined as string | undefined,
			queryFn: ({ pageParam }) => load(pageParam),
			getNextPageParam: (page) => page.nextCursor ?? undefined,
		});
		const result = await observer.fetchNextPage();
		expect(load).toHaveBeenCalledExactlyOnceWith("older");
		expect(result.hasNextPage).toBe(false);
		persister.flush();
		expect(queryClient.getQueryData(list)).toEqual({ pages: [newest, older], pageParams: [null, "older"] });
		queryClient.setQueryData(list, { pages: [newest], pageParams: [undefined] });
		persister.flush();
		expect(writes).toHaveBeenCalledTimes(1);
		observer.destroy();
		unsubscribe();
		queryClient.clear();
	}
});

test("balance updates ride the next durable write and revalidate on launch without invalidating live data", async () => {
	vi.useFakeTimers();
	const { storage } = legacyCache();
	const queryClient = createQueryClient();
	const persister = createPersister(storage);
	const options = { queryClient, persister, buster: CACHE_VERSION, dehydrateOptions };
	await persistQueryClientRestore(options);
	const writes = vi.spyOn(storage, "set");
	const unsubscribe = persistQueryClientSubscribe(options);
	for (let balance = 89; balance >= 45; balance--) {
		queryClient.setQueryData(keys.quota(), quota(balance));
		await vi.advanceTimersByTimeAsync(1100);
	}
	expect(writes).not.toHaveBeenCalled();
	expect(queryClient.getQueryState(keys.quota())?.isInvalidated).toBe(false);
	for (const key of [keys.quotaConfig(), keys.quotaRates(), keys.ledger()]) {
		queryClient.setQueryData(key, { version: 1 });
		persister.flush();
		queryClient.setQueryData(key, { version: 2 });
		persister.flush();
	}
	expect(writes).toHaveBeenCalledTimes(6);
	unsubscribe();
	queryClient.clear();

	const restored = createQueryClient();
	await persistQueryClientRestore({ ...options, queryClient: restored, persister: createPersister(storage) });
	expect(restored.getQueryData(keys.quota())).toEqual(quota(45));
	const fetch = vi.fn(async () => quota(42));
	const observer = new QueryObserver(restored, { queryKey: keys.quota(), queryFn: fetch, staleTime: 30_000 });
	const stop = observer.subscribe(() => {});
	await vi.advanceTimersByTimeAsync(1);
	expect(fetch).toHaveBeenCalledOnce();
	expect(restored.getQueryData(keys.quota())).toEqual(quota(42));
	stop();
	restored.clear();
});

test("cycle, cards, rules, grants and exhausted pools persist even without another query changing", async () => {
	const { storage } = legacyCache();
	const queryClient = createQueryClient();
	const persister = createPersister(storage);
	const options = { queryClient, persister, buster: CACHE_VERSION, dehydrateOptions };
	await persistQueryClientRestore(options);
	const writes = vi.spyOn(storage, "set");
	const unsubscribe = persistQueryClientSubscribe(options);
	const { main } = quota(90).pools;
	for (const change of [
		{ cycle: { start: "tomorrow", resetsAt: "next" } },
		{ resetCards: { items: [{ id: "new" }] } },
		{ configVersion: 2 },
		{ overflow: { main: { overflow: true } } },
		{ granted: 120 },
		{ pools: { main: { ...main, granted: 120 } } },
		{ pools: { main: { ...main, daily: { ...main.daily, granted: 80 } } } },
		{ pools: { main: { ...main, remaining: 0 } } },
	]) {
		for (const data of [{ ...quota(90), ...change }, quota(90)]) {
			writes.mockClear();
			queryClient.setQueryData(keys.quota(), data);
			persister.flush();
			expect(writes).toHaveBeenCalledOnce();
			expect(storage.get(CACHE_STORAGE_KEY)).toContain(JSON.stringify(data));
		}
	}
	unsubscribe();
	queryClient.clear();
});

test("a refused migration write leaves the old snapshot readable and retries on restart", async () => {
	const { storage, raw } = legacyCache();
	vi.spyOn(storage, "set").mockImplementationOnce(() => {});
	for (let launch = 0; launch < 2; launch++) {
		const queryClient = createQueryClient();
		await persistQueryClientRestore({ queryClient, persister: createPersister(storage), buster: CACHE_VERSION });
		expect(queryClient.getQueryData(list)).toEqual({ pages: [newest], pageParams: [null] });
		expect(storage.get(CACHE_STORAGE_KEY) === raw).toBe(launch === 0);
		queryClient.clear();
	}
});
