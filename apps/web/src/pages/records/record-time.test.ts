import type { PersonalRecord } from "@yonder/protocol";
import { expect, test } from "vitest";
import { dateKey, durationLabel, groupRecords, recordDate, wallTime } from "./record-time.ts";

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

test("saved originals group with the save day and pins never duplicate in the feed", () => {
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
	expect(grouped.days).toHaveLength(1);
	expect(grouped.days[0]).toMatchObject({ key: "2026-12-27", entries: [lastWeek, note] });
	expect(lastWeek.at).toBe("2026-12-20");
});

test("a date without a time stays a local day, recordings preserve hours", () => {
	expect(dateKey(recordDate("2026-12-21"))).toBe("2026-12-21");
	expect(wallTime("2026-12-21")).toBe("");
	expect(wallTime("2026-12-21T09:04:00")).toBe("09:04");
	expect(durationLabel(3661999)).toBe("1:01:01");
	expect(durationLabel(1400)).toBe("00:01");
});
