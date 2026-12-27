import { dehydrate } from "@tanstack/react-query";
import { afterEach, describe, expect, test, vi } from "vitest";
import { CACHE_STORAGE_KEY, createPersister, createQueryClient } from "../query/client.ts";
import { createBrowserStorage, createDefaultStorage, createMemoryStorage } from "./index.ts";

/** The smallest thing that behaves like Storage for the adapter. */
function fakeStorage() {
	const map = new Map<string, string>();
	return {
		getItem: (key: string) => map.get(key) ?? null,
		setItem: (key: string, value: string) => void map.set(key, value),
		removeItem: (key: string) => void map.delete(key),
		key: (index: number) => [...map.keys()][index] ?? null,
		get length() {
			return map.size;
		},
		map,
	};
}

describe("browser storage adapter", () => {
	test("namespaces its keys so it cannot collide with another app on the same origin", () => {
		const raw = fakeStorage();
		const storage = createBrowserStorage(raw);
		storage.set("theme", "dark");
		expect(raw.map.get("yonder.theme")).toBe("dark");
		expect(storage.get("theme")).toBe("dark");
	});

	test("clear removes only its own keys", () => {
		const raw = fakeStorage();
		const storage = createBrowserStorage(raw);
		raw.setItem("someone-else", "keep me");
		storage.set("theme", "dark");
		storage.set("locale", "en");
		storage.clear();
		expect(storage.get("theme")).toBeNull();
		expect(storage.get("locale")).toBeNull();
		expect(raw.map.get("someone-else")).toBe("keep me");
	});

	test("a storage that throws degrades quietly", () => {
		const raw = fakeStorage();
		const storage = createBrowserStorage({
			...raw,
			setItem: () => {
				throw new Error("quota");
			},
		});
		expect(() => storage.set("theme", "dark")).not.toThrow();
		expect(storage.get("theme")).toBeNull();
	});
});

describe("default storage when the probe fails", () => {
	afterEach(() => vi.unstubAllGlobals());
	test("a full store still restores v4, accepts a smaller replacement and clears on sign-out", async () => {
		const raw = fakeStorage();
		const client = createQueryClient();
		client.setQueryData(["me"], { member: { id: "returning" } });
		const root = `yonder.${CACHE_STORAGE_KEY}`;
		raw.setItem(root, JSON.stringify({ buster: "4", timestamp: Date.now(), clientState: dehydrate(client) }));
		const write = raw.setItem;
		raw.setItem = (key, value) => {
			if (value.length > (raw.getItem(key)?.length ?? 0)) throw new DOMException("full", "QuotaExceededError");
			write(key, value);
		};
		vi.stubGlobal("localStorage", raw);
		const store = createDefaultStorage();
		const persister = createPersister(store);
		expect((await persister.restoreClient())?.clientState.queries[0]?.state.data).toEqual({
			member: { id: "returning" },
		});
		store.set(CACHE_STORAGE_KEY, "shorter");
		expect(raw.getItem(root)).toBe("shorter");
		persister.resetSession();
		expect(raw.getItem(root)).toBeNull();
		client.clear();
	});

	test.each(["empty", "unrelated", "denied"])("%s storage falls back to memory", (reason) => {
		const raw = fakeStorage();
		if (reason === "unrelated") raw.setItem("another-app", "keep");
		if (reason === "denied") raw.setItem("yonder.theme", "old");
		raw.setItem = () => {
			throw new DOMException("blocked", reason === "denied" ? "SecurityError" : "QuotaExceededError");
		};
		vi.stubGlobal("localStorage", raw);
		const store = createDefaultStorage();
		store.set("theme", "new");
		expect(store.get("theme")).toBe("new");
		expect(raw.map.size).toBe(reason === "empty" ? 0 : 1);
	});
});

describe("memory storage", () => {
	test("works and clears", () => {
		const storage = createMemoryStorage();
		storage.set("a", "1");
		expect(storage.get("a")).toBe("1");
		storage.remove("a");
		expect(storage.get("a")).toBeNull();
		storage.set("b", "2");
		storage.clear();
		expect(storage.get("b")).toBeNull();
	});
});
