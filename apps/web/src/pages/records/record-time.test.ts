import type { PersonalRecord } from "@yonder/protocol";
import { expect, test } from "vitest";
import { dateKey, durationLabel, groupRecords, recordDate, sourceTime, wallTime } from "./record-time.ts";

const note: PersonalRecord = {
	id: "note:1",
	at: "2026-12-27",
	kind: "note",
	title: "A",
	tags: [],
	attachments: [],
	pinned: false,
	saved: true,
};

test("saved originals keep their order and pins never duplicate in the feed", () => {
	const lastWeek = {
		...note,
		kind: "message" as const,
		id: "message:2",
		at: "2026-12-20",
		savedAt: "2026-12-27T10:00:00",
	};
	const pin = { ...note, id: "item:3", pinned: true };
	const grouped = groupRecords([pin, lastWeek, note, lastWeek, pin]);
	expect(grouped.pins).toEqual([pin]);
	expect(grouped.entries).toEqual([lastWeek, note]);
	expect(lastWeek.at).toBe("2026-12-20");
});

test("a date without a time stays a local day, recordings preserve hours", () => {
	expect(dateKey(recordDate("2026-12-21"))).toBe("2026-12-21");
	expect(wallTime("2026-12-21")).toBe("");
	expect(wallTime("2026-12-21T09:04:00")).toBe("09:04");
	expect(durationLabel(3661999)).toBe("1:01:01");
	expect(durationLabel(1400)).toBe("00:01");
});

test("recent cards cross New Year without a year label and keep full source timestamps", () => {
	const now = new Date(2027, 0, 1, 23, 59);
	const t = (key: string) => key;
	expect(sourceTime("2027-01-01T09:04:00", "zh-CN", t, "card", now)).toBe("09:04");
	expect(sourceTime("2026-12-31", "zh-CN", t, "card", now)).toBe("records.yesterday");
	expect(sourceTime("2026-12-29T09:04:00", "zh-CN", t, "card", now)).toBe("12月29日");
	expect(sourceTime("2026-12-29T09:04:00", "zh-CN", t, "full", now)).toBe("2026年12月29日 09:04");
	expect(sourceTime("2026-12-02T00:01:00", "zh-CN", t, "card", now)).toBe("12月2日");
});

test("cards older than 30 local calendar days retain a previous year", () => {
	const now = new Date(2027, 0, 1, 0, 1);
	expect(sourceTime("2026-12-01T23:59:00", "zh-CN", String, "card", now)).toBe("2026年12月1日");
	expect(sourceTime("2025-12-29", "zh-CN", String, "card", now)).toBe("2025年12月29日");
});
