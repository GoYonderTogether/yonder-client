import type { ItemDetail } from "@yonder/protocol";
import { expect, test } from "vitest";
import { executionDetail } from "./items.ts";

const first: ItemDetail = {
	id: "first",
	source: "subtask",
	title: "First report",
	botMemberId: "bot",
	conversationId: "one",
	state: "completed",
	startedAt: "2026-12-01T10:00:00Z",
	endedAt: "2026-12-01T10:05:00Z",
	failureReason: null,
	result: "Partial",
	instruction: null,
	steps: [],
	cancellable: false,
	pausable: false,
};
const next: ItemDetail = {
	...first,
	id: "next",
	title: "Next action",
	conversationId: "two",
	startedAt: "2026-12-02T10:00:00Z",
	endedAt: null,
	state: "waiting_user",
	waitingReason: "Which version?",
	result: null,
	cancellable: true,
};
const group = { ...next, id: first.id, executionId: next.id, executions: [first, next] };
test.each([first, next])("execution $id keeps its own chat, time, state and controls", (row) => {
	expect(executionDetail(group, row.id)).toMatchObject({
		...row,
		groupId: first.id,
		executionId: row.id,
		executionIds: ["first", "next"],
	});
	expect(executionDetail(group, first.id).waitingReason).toBeUndefined();
});
test("a missing or inaccessible execution never inherits representative controls", () => {
	const invalid = [
		{ ...first, archived: true },
		{ ...next, botMemberId: "other" },
	];
	for (const row of invalid) expect(() => executionDetail({ ...group, executions: invalid }, row.id)).toThrow();
});
test("standalone results remain unchanged", () => expect(executionDetail(first, first.id)).toBe(first));
