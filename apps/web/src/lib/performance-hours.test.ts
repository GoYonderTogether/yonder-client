// @vitest-environment jsdom
import { createMemoryStorage } from "@yonder/ui-data";
import { afterEach, expect, test, vi } from "vitest";
import { createPerformanceHours, isRecordingPollObserved, reportRecordingPoll } from "./performance-hours.ts";

const hour = 3_600_000;
const storage = () => {
	const store = createMemoryStorage();
	store.set("installation-id", "a");
	vi.useFakeTimers();
	vi.setSystemTime(500_000 * hour);
	return store;
};
afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

test("only active polls count, batched and retained across reconnects in the same account, installation and version", () => {
	const store = storage();
	const set = vi.spyOn(store, "set");
	const history = createPerformanceHours(store, "owner", "1");
	expect(isRecordingPollObserved()).toBe(false);
	reportRecordingPoll(200, 0, "full");
	history.start();
	expect(isRecordingPollObserved()).toBe(true);
	reportRecordingPoll(16, 1_799_999, "full");
	reportRecordingPoll(50, 1_800_000, "active");
	reportRecordingPoll(250, hour, "progress");
	reportRecordingPoll(10, hour, "error");
	reportRecordingPoll(-1, 0, "active");
	reportRecordingPoll(12, Number.NaN, "active");
	expect(set).not.toHaveBeenCalled();
	vi.advanceTimersByTime(90_000);
	expect(set).toHaveBeenCalledTimes(1);
	const expected = [
		{
			hour: 500_000,
			pointer: [0, 0, 0, 0, 0],
			frame: [0, 0, 0, 0, 0],
			recording: [3, 3, 2, 1, 1],
			longRecording: [2, 2, 2, 1, 1],
			full: 1,
			active: 1,
			progress: 1,
			errors: 1,
		},
	];
	history.stop();
	expect(isRecordingPollObserved()).toBe(false);
	expect(history.snapshot()).toEqual([]);
	for (const [installation, person, version] of [
		["a", "other", "1"],
		["a", "owner", "2"],
		["b", "owner", "1"],
	] as const) {
		store.set("installation-id", installation);
		const other = createPerformanceHours(store, person, version);
		other.start();
		expect(other.snapshot()).toEqual([]);
		other.stop();
	}
	store.set("installation-id", "a");
	history.start();
	expect(history.snapshot()).toEqual(expected);
	history.stop();
});

test("frame time stays with the original press, only one pending, background cancels and flushes", () => {
	const store = storage();
	const history = createPerformanceHours(store, "owner", "1");
	const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
	vi.spyOn(document, "hasFocus").mockReturnValue(true);
	vi.setSystemTime(500_001 * hour - 1);
	history.start();
	const now = performance.now();
	history.pointer(now - 99, 99);
	history.pointer(now, 0);
	vi.advanceTimersByTime(20);
	history.pointer(performance.now(), 0);
	visible.mockReturnValue("hidden");
	document.dispatchEvent(new Event("visibilitychange"));
	expect(vi.getTimerCount()).toBe(0);
	history.stop();
	history.start();
	expect(history.snapshot()).toMatchObject([
		{ hour: 500_000, pointer: [2, 1, 1, 0, 0], frame: [1, 1, 1, 1, 0] },
		{ hour: 500_001, pointer: [1, 0, 0, 0, 0], frame: [0, 0, 0, 0, 0] },
	]);
	history.stop();
});

test("rolling 24-hour window rejects malformed, oversized and inconsistent local data", () => {
	const store = storage();
	const history = createPerformanceHours(store, "owner", "1");
	history.start();
	for (let i = 0; i < 26; i++) {
		vi.setSystemTime((500_000 + i) * hour);
		reportRecordingPoll(1, 0, "active");
	}
	const rows = history.snapshot();
	expect(rows).toHaveLength(24);
	expect(rows[0]?.hour).toBe(500_002);
	history.stop();
	const key = store.keys?.("performance-hours:")[0];
	if (!key) throw new Error("missing history");
	const row = rows[0];
	for (const hours of [
		[{ ...row, extra: 1 }],
		[{ ...row, errors: 1_000_001 }],
		[{ ...row, pointer: [0, 1, 0, 0, 0] }],
		[{ ...row, frame: [1, 0, 0, 0, 0] }],
		[{ ...row, full: 1 }],
		[row, row],
		[...rows, row],
	]) {
		store.set(key, JSON.stringify({ version: "1", hours }));
		history.start();
		expect(history.snapshot()).toEqual([]);
		history.stop();
	}
	const remove = vi.spyOn(store, "remove");
	history.clear();
	history.clear();
	expect(remove).toHaveBeenCalledTimes(1);
});

test("unavailable storage never interrupts polling or disposal", () => {
	const store = storage();
	const history = createPerformanceHours(store, "owner", "1");
	history.start();
	reportRecordingPoll(8, 0, "full");
	store.set =
		store.get =
		store.remove =
			() => {
				throw new Error("unavailable");
			};
	history.stop();
	history.clear();
	history.start();
	expect(isRecordingPollObserved()).toBe(false);
	history.stop();
});
