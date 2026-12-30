import { afterEach, describe, expect, it, vi } from "vitest";
import { installBrowserCompat } from "./browser-compat.ts";

type SavedDescriptor = { target: object; key: PropertyKey; descriptor: PropertyDescriptor | undefined };

const saved: SavedDescriptor[] = [];

function removeProperty(target: object, key: PropertyKey) {
	saved.push({ target, key, descriptor: Object.getOwnPropertyDescriptor(target, key) });
	Object.defineProperty(target, key, { value: undefined, writable: true, configurable: true });
}

afterEach(() => {
	while (saved.length > 0) {
		const entry = saved.pop();
		if (!entry) continue;
		if (entry.descriptor) Object.defineProperty(entry.target, entry.key, entry.descriptor);
		else Reflect.deleteProperty(entry.target, entry.key);
	}
	vi.useRealTimers();
});

describe("installBrowserCompat", () => {
	it("leaves existing native implementations untouched", () => {
		const originals = {
			canParse: URL.canParse,
			hasOwn: Object.hasOwn,
			arrayAt: Array.prototype.at,
			stringAt: String.prototype.at,
			findLast: Array.prototype.findLast,
			findLastIndex: Array.prototype.findLastIndex,
			toReversed: Array.prototype.toReversed,
			toSorted: Array.prototype.toSorted,
			replaceAll: String.prototype.replaceAll,
			randomUUID: crypto.randomUUID,
			timeout: AbortSignal.timeout,
		};

		installBrowserCompat();

		expect(URL.canParse).toBe(originals.canParse);
		expect(Object.hasOwn).toBe(originals.hasOwn);
		expect(Array.prototype.at).toBe(originals.arrayAt);
		expect(String.prototype.at).toBe(originals.stringAt);
		expect(Array.prototype.findLast).toBe(originals.findLast);
		expect(Array.prototype.findLastIndex).toBe(originals.findLastIndex);
		expect(Array.prototype.toReversed).toBe(originals.toReversed);
		expect(Array.prototype.toSorted).toBe(originals.toSorted);
		expect(String.prototype.replaceAll).toBe(originals.replaceAll);
		expect(crypto.randomUUID).toBe(originals.randomUUID);
		expect(AbortSignal.timeout).toBe(originals.timeout);
	});

	it("polyfills URL.canParse", () => {
		removeProperty(URL, "canParse");
		installBrowserCompat();
		expect(URL.canParse("https://yonderbot.net/")).toBe(true);
		expect(URL.canParse("/download", "https://yonderbot.net")).toBe(true);
		expect(URL.canParse("not a url")).toBe(false);
	});

	it("polyfills Object.hasOwn", () => {
		removeProperty(Object, "hasOwn");
		installBrowserCompat();
		const proto = { inherited: true };
		const obj = Object.create(proto) as { own?: number };
		obj.own = 1;
		expect(Object.hasOwn(obj, "own")).toBe(true);
		expect(Object.hasOwn(obj, "inherited")).toBe(false);
		expect(() => Object.hasOwn(null as unknown as object, "a")).toThrow(TypeError);
		expect(() => Object.hasOwn(undefined as unknown as object, "a")).toThrow(TypeError);
	});

	it("polyfills Array.prototype.at and String.prototype.at", () => {
		removeProperty(Array.prototype, "at");
		removeProperty(String.prototype, "at");
		installBrowserCompat();
		expect([10, 20, 30].at(0)).toBe(10);
		expect([10, 20, 30].at(-1)).toBe(30);
		expect([10, 20, 30].at(5)).toBeUndefined();
		expect([10, 20, 30].at(-4)).toBeUndefined();
		expect("abc".at(1)).toBe("b");
		expect("abc".at(-1)).toBe("c");
		expect("abc".at(3)).toBeUndefined();
		expect("abc".at(-4)).toBeUndefined();
	});

	it("polyfills Array.prototype.findLast and findLastIndex", () => {
		removeProperty(Array.prototype, "findLast");
		removeProperty(Array.prototype, "findLastIndex");
		installBrowserCompat();
		const items = [
			{ id: 1, ok: true },
			{ id: 2, ok: false },
			{ id: 3, ok: true },
		];
		expect(items.findLast((item) => item.ok)).toEqual({ id: 3, ok: true });
		expect(items.findLast((item) => item.id === 99)).toBeUndefined();
		expect(items.findLastIndex((item) => item.ok)).toBe(2);
		expect(items.findLastIndex((item) => item.id === 99)).toBe(-1);
		expect(() => items.findLast(null as unknown as () => boolean)).toThrow(TypeError);
		expect(() => items.findLastIndex(null as unknown as () => boolean)).toThrow(TypeError);
	});

	it("polyfills Array.prototype.toReversed and toSorted without mutating the source", () => {
		removeProperty(Array.prototype, "toReversed");
		removeProperty(Array.prototype, "toSorted");
		installBrowserCompat();
		const original = [3, 1, 2];
		expect(original.toReversed()).toEqual([2, 1, 3]);
		expect(original.toSorted()).toEqual([1, 2, 3]);
		expect(original.toSorted((a, b) => b - a)).toEqual([3, 2, 1]);
		expect(original).toEqual([3, 1, 2]);
		expect(() => original.toSorted(123 as unknown as (a: number, b: number) => number)).toThrow(TypeError);
	});

	it("polyfills String.prototype.replaceAll for strings, functions, and global regexes", () => {
		removeProperty(String.prototype, "replaceAll");
		installBrowserCompat();
		expect("a-b-a".replaceAll("a", "x")).toBe("x-b-x");
		expect("a-b-a".replaceAll("a", (_m, offset) => String(offset))).toBe("0-b-4");
		expect("ab".replaceAll("", "-")).toBe("-a-b-");
		expect("ab".replaceAll("", (_m, offset) => String(offset))).toBe("0a1b2");
		expect("a1b2".replaceAll(/\d/g, "#")).toBe("a#b#");
		expect(() => "a1".replaceAll(/\d/, "#")).toThrow(TypeError);
	});

	it("polyfills crypto.randomUUID with a valid RFC 4122 v4 UUID", () => {
		removeProperty(crypto, "randomUUID");
		installBrowserCompat();
		const first = crypto.randomUUID();
		const second = crypto.randomUUID();
		expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(second).not.toBe(first);
	});

	it("polyfills AbortSignal.timeout", () => {
		vi.useFakeTimers();
		removeProperty(AbortSignal, "timeout");
		installBrowserCompat();
		const signal = AbortSignal.timeout(50);
		expect(signal.aborted).toBe(false);
		vi.advanceTimersByTime(50);
		expect(signal.aborted).toBe(true);
		expect(signal.reason?.name).toBe("TimeoutError");
	});
});
