import { expect, test } from "vitest";
import { day, entry } from "../memory-timeline-fixture.ts";
import { toTimelineDays } from "../timeline/timeline-model.ts";
import { isMediaTag, memoirMetadata, parseMemoir } from "./memoir-data.ts";
import { organizeMemoirDay } from "./memoir-events.tsx";

test("memoir file reads preserved JSON flow frontmatter, and malformed structures fall back", () => {
	const period = {
		type: "memoir-period",
		period: "2026-09-01--2026-11-30",
		title: "一个季度",
		subtitle: "三个月",
		themes: [],
		facts: [],
		moments: [],
	};
	const file = {
		path: "/notes/memoir/2026-09-01--2026-11-30/index.md",
		content: `---\n${JSON.stringify(period)}\n---\n实际正文`,
	};
	expect(parseMemoir(file)).toMatchObject({ body: "实际正文", events: {} });
	expect(parseMemoir({ ...file, content: JSON.stringify({ ...period, moments: [{ title: "坏数据" }] }) })).toBeNull();
	expect(parseMemoir({ ...file, content: "正文而非元数据" })).toBeNull();
	expect(memoirMetadata('{"type":"memoir-events","events":{}}')).toMatchObject({ type: "memoir-events" });
});

test("parseMemoir reuses pre-parsed metadata and safely rejects invalid metadata inputs", () => {
	const period = {
		type: "memoir-period",
		period: "2026-09-01--2026-11-30",
		title: "一个季度",
		subtitle: "三个月",
		themes: [],
		facts: [],
		moments: [],
	};
	const validFile = {
		path: "/notes/memoir/2026-09-01--2026-11-30/index.md",
		content: `---\n${JSON.stringify(period)}\n---\n正文`,
	};
	const preParsed = { ...period, body: "复用正文" };
	expect(parseMemoir({ path: validFile.path, content: "{invalid json" }, preParsed)).toMatchObject({
		body: "复用正文",
		events: {},
	});
	expect(parseMemoir(validFile, null)).toBeNull();
	expect(parseMemoir(validFile, [] as unknown as Record<string, unknown>)).toBeNull();
	expect(parseMemoir(validFile, "bad" as unknown as Record<string, unknown>)).toBeNull();
	expect(parseMemoir(validFile, 123 as unknown as Record<string, unknown>)).toBeNull();
	const throwingMeta = Object.defineProperty({}, "title", {
		get() {
			throw new Error("boom");
		},
	}) as Record<string, unknown>;
	expect(parseMemoir(validFile, throwingMeta)).toBeNull();
	expect(parseMemoir(validFile, { ...period, eventFiles: ["/notes/other/events.json"] })).toBeNull();
	expect(
		parseMemoir(
			{ path: "/notes/memoir/2026-09-01--2026-11-30/theme.md", content: "{invalid json" },
			{
				type: "memoir-theme",
				period: "2026-09-01--2026-11-30",
				patternId: "p1",
				version: 1,
				category: "work",
				title: "主题",
				body: "内容",
				first: "2026-11-10",
				last: "2026-11-01",
				count: 3,
				occurrences: [
					{ date: "2026-11-01", entry: "a" },
					{ date: "2026-11-05", entry: "b" },
					{ date: "2026-11-10", entry: "c" },
				],
				changes: [],
				photos: [],
			},
		),
	).toBeNull();
});

test("same-day members fold from L1 while original ids and new facts survive", () => {
	const a = entry("first", "note", "第一条", { text: "原始说明" });
	const b = entry("second", "note", "另一条", { text: "重复说明" });
	const events =
		toTimelineDays(
			[
				day("2026-11-16", [
					{ type: "entry", entry: a },
					{ type: "entry", entry: b },
				]),
			],
			new Date(),
		)[0]?.events ?? [];
	const grouped = organizeMemoirDay(events, {
		first: { themeIds: ["pattern"], hasNewFacts: true },
		second: { themeIds: ["pattern"], hasNewFacts: false },
	});
	expect(grouped).toHaveLength(1);
	expect(grouped[0]?.memoirFolded?.[0]?.entry?.id).toBe("second");
	expect(grouped[0]?.memoirFolded?.[0]?.steps).toEqual([]);
	expect(events[1]?.steps.length).toBeGreaterThan(0);
});

test("medium-only labels are removed without hiding the WeChat integration topic", () => {
	for (const tag of ["微信", "微信群", "发图", "相册", "截图", "拍照", "朋友圈", "录音"])
		expect(isMediaTag(tag)).toBe(true);
	expect(isMediaTag("微信接入")).toBe(false);
});
