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
