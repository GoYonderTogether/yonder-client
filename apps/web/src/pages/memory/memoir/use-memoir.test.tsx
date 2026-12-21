// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import type { MemoryFileContent } from "@yonder/protocol";
import { beforeEach, expect, test, vi } from "vitest";
import { MEMOIR_PREFIX } from "./memoir-data.ts";
import { useMemoir } from "./use-memoir.ts";

const state = vi.hoisted(() => ({
	items: [] as { path: string }[],
	files: {} as Record<string, MemoryFileContent>,
	indexPath: undefined as string | undefined,
	requestedPaths: [] as string[],
}));

vi.mock("@yonder/ui-data", () => ({
	keys: { memory: { file: (path: string) => ["memory", "file", path] as const } },
	useApi: () => ({ memoryFile: vi.fn() }),
	useMemoryFiles: () => ({ data: { items: state.items }, isPending: false, error: null }),
	useMemoryFile: (path: string | undefined) => {
		state.indexPath = path;
		return { data: path ? state.files[path] : undefined, isPending: false, error: null };
	},
}));

vi.mock("@tanstack/react-query", () => ({
	useQueries: ({
		queries,
	}: {
		queries: { queryKey: readonly [string, string, string]; select: (data: MemoryFileContent) => unknown }[];
	}) => {
		state.requestedPaths = queries.map((q) => q.queryKey[2]);
		return queries.map((q) => {
			const file = state.files[q.queryKey[2]];
			return { data: file ? q.select(file) : undefined, isPending: false, error: null };
		});
	},
}));

function makeFile(path: string, content: string): MemoryFileContent {
	return {
		path,
		title: path,
		kind: "note",
		visibility: "private",
		updatedAt: "2026-11-30T00:00:00Z",
		updatedBy: "system",
		updatedByName: null,
		userEdited: false,
		draft: false,
		content,
		version: 1,
		sources: [],
		limit: { length: 1000, unit: "bytes" },
		links: [],
	};
}

function makeTheme(patternId: string, last: string) {
	return JSON.stringify({
		type: "memoir-theme",
		period: "2026-09-01--2026-11-30",
		patternId,
		version: 1,
		category: "work",
		title: patternId,
		body: `body-${patternId}`,
		first: "2026-10-01",
		last,
		count: 3,
		occurrences: [
			{ date: "2026-10-01", entry: "e1" },
			{ date: "2026-10-10", entry: "e2" },
			{ date: last, entry: "e3" },
		],
		changes: [],
		photos: [],
	});
}

beforeEach(() => {
	state.items = [];
	state.files = {};
	state.indexPath = undefined;
	state.requestedPaths = [];
});

test("deduplicates theme/event paths, skips missing files, collects fallbacks, and merges events", () => {
	const base = `${MEMOIR_PREFIX}2026-09-01--2026-11-30`;
	const index = `${base}/index.md`;
	const themeOld = `${base}/theme-a.json`;
	const themeNew = `${base}/theme-b.json`;
	const broken = `${base}/broken.md`;
	const eventsA = `${base}/events-a.json`;
	const eventsB = `${base}/events-b.json`;
	const missingTheme = `${base}/missing-theme.json`;
	const missingEvents = `${base}/missing-events.json`;

	state.items = [index, themeOld, themeNew, broken, eventsA, eventsB].map((path) => ({ path }));
	state.files = {
		[index]: makeFile(
			index,
			`---\n${JSON.stringify({
				type: "memoir-period",
				period: "2026-09-01--2026-11-30",
				title: "Q4",
				subtitle: "sub",
				themes: [themeOld, themeOld, themeNew, broken, missingTheme],
				eventFiles: [eventsA, eventsA, themeNew, eventsB, missingEvents],
				facts: [],
				moments: [],
				events: {
					base: { themeIds: ["a"], hasNewFacts: false },
					shared: { themeIds: ["index"], hasNewFacts: false },
				},
			})}\n---\nindex body`,
		),
		[themeOld]: makeFile(themeOld, makeTheme("old", "2026-11-01")),
		[themeNew]: makeFile(themeNew, makeTheme("new", "2026-11-20")),
		[broken]: makeFile(broken, "not valid memoir"),
		[eventsA]: makeFile(
			eventsA,
			JSON.stringify({
				type: "memoir-events",
				events: {
					shared: { themeIds: ["events-a"], hasNewFacts: true },
					onlyA: { themeIds: ["a"], hasNewFacts: false },
					invalid: { themeIds: "bad", hasNewFacts: false },
				},
			}),
		),
		[eventsB]: makeFile(
			eventsB,
			JSON.stringify({
				type: "memoir-events-extra",
				events: {
					shared: { themeIds: ["events-b"], hasNewFacts: false },
					onlyB: { themeIds: ["b"], hasNewFacts: true },
				},
			}),
		),
	};

	const { result } = renderHook(() => useMemoir());

	expect(state.indexPath).toBe(index);
	expect(state.requestedPaths).toEqual([themeOld, themeNew, broken, eventsA, eventsB]);
	expect(result.current.themes.map((t) => t.patternId)).toEqual(["new", "old"]);
	expect(result.current.fallbacks).toEqual([broken]);
	expect(result.current.period?.events).toEqual({
		base: { themeIds: ["a"], hasNewFacts: false },
		shared: { themeIds: ["events-b"], hasNewFacts: false },
		onlyA: { themeIds: ["a"], hasNewFacts: false },
		onlyB: { themeIds: ["b"], hasNewFacts: true },
	});
});
