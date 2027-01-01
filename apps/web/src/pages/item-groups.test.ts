import type { ItemSummary } from "@yonder/protocol";
import { expect, test } from "vitest";
import { activityItem, groupItems } from "./item-groups.ts";

function item(id: string, overrides: Partial<ItemSummary> = {}): ItemSummary {
	const at = "2026-12-01T01:00:00Z";
	return {
		id,
		source: "subtask",
		groupId: "same",
		title: "复核微信同步",
		state: "completed",
		botMemberId: "bot",
		conversationId: "primary",
		startedAt: at,
		endedAt: at,
		result: "完成",
		failureReason: null,
		...overrides,
	};
}
test("the newest outcome heads the group and older running or unanswered work stays addressable", () => {
	const waiting = item("wait", { state: "waiting_user" });
	const running = item("live", { state: "running", endedAt: null });
	const done = item("new", { endedAt: "2026-12-03T01:00:00Z" });
	const previous = item("prior", { state: "failed" });
	const rows = groupItems([waiting, running, done, previous]);
	expect(rows).toHaveLength(1);
	expect(rows[0]?.item).toBe(done);
	expect(rows[0]?.items).toEqual([done, waiting, running, previous]);
	expect(rows[0]?.pending).toEqual([waiting, running]);
	expect(rows.map(activityItem)).toEqual([{ item: waiting, section: "waiting_user", marked: false, pending: 1 }]);
	const filed = groupItems([waiting, running, done, previous], [done.endedAt]);
	expect(filed.map(activityItem)).toEqual([{ item: running, section: "running", marked: false, pending: 0 }]);
});
test("only explicit subtask groups on the same Bot are merged", () => {
	const records = [
		item("plain", { groupId: "" }),
		item("white", { groupId: "  " }),
		item("same"),
		item("same", { botMemberId: "other" }),
		item("session", { source: "conversation" }),
		item("plan", { source: "schedule_run" }),
		item("audio", { source: "meeting" }),
		item("different", { groupId: "different" }),
	];
	expect(groupItems(records).map((row) => row.item)).toEqual(records);
});
test("manual marks follow the original execution through sorting and never settle a sibling", () => {
	const old = item("old", { state: "waiting_user" });
	const recent = item("new", { state: "waiting_user", endedAt: "2026-12-05T05:00:00Z" });
	const mark = "2026-12-06T05:00:00Z";
	expect(groupItems([old, recent], [null, mark])[0]).toMatchObject({ item: recent, mark, pending: [old] });
	expect(groupItems([old, recent], [mark, null])[0]).toMatchObject({ item: recent, mark: null, pending: [] });
});
test("overlapping history cannot undo an archive or replace the live copy", () => {
	const active = item("x", { state: "running" });
	const archived = item("y", { archived: true });
	expect(groupItems([active, archived, item("x"), item("y")])[0]?.items).toEqual([active]);
});
test("recent groups come first even when executions started earlier", () => {
	const updated = { ...item("a"), updatedAt: "2026-12-10T00:00:00Z" };
	const earlier = item("b", { groupId: "b", endedAt: "2026-12-04T00:00:00Z" });
	expect(groupItems([earlier, updated]).map((row) => row.item.id)).toEqual(["a", "b"]);
});

test("a child can point to an original execution that has no grouping metadata", () => {
	const root = item("root");
	delete root.groupId;
	const retry = item("retry", { groupId: "root", endedAt: "2026-12-04T00:00:00Z" });
	const group = groupItems([root, retry]);
	expect(group).toHaveLength(1);
	expect(group[0]?.items).toEqual([retry, root]);
});

test("a stale intermediate pointer resolves to its original execution in the same Bot only", () => {
	const latest = item("latest", { groupId: "retry", endedAt: "2026-12-05T00:00:00Z" });
	const retry = item("retry", { groupId: "root", endedAt: "2026-12-04T00:00:00Z" });
	const root = item("root", { groupId: "root" });
	const otherBot = item("retry", { groupId: "root", botMemberId: "another" });
	const unrelated = item("other", { source: "meeting", groupId: "root" });
	expect(groupItems([latest, retry, root, otherBot, unrelated]).map((group) => group.items)).toEqual([
		[latest, retry, root],
		[otherBot],
		[unrelated],
	]);
});

test("malformed cyclic pointers do not merge unrelated records", () => {
	const a = item("a", { groupId: "b" }),
		b = item("b", { groupId: "a" });
	expect(groupItems([a, b])).toHaveLength(2);
});
