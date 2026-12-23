import type { ItemDetail } from "@yonder/protocol";
import { expect, test } from "vitest";
import { taskBrief, taskStatement } from "./task-brief.ts";

const at = "2026-12-23T09:00:00Z";
const task: ItemDetail = {
	id: "task",
	source: "subtask",
	title: "核对发票",
	state: "completed",
	botMemberId: "bot",
	conversationId: "chat",
	startedAt: at,
	endedAt: "2026-12-23T09:10:00Z",
	result: "收到三张发票。仍缺一张。",
	failureReason: null,
	instruction: "内部执行说明",
	steps: [],
	cancellable: false,
	pausable: false,
};

test("a short result retains qualifications, across both task sources", () => {
	expect(taskBrief(task)).toBe(task.result);
	expect(taskBrief({ ...task, source: "schedule_run" })).toBe(task.result);
	expect(taskBrief({ ...task, source: "conversation" })).toBeNull();
});

test("only an explicit unique conclusion can stand for a longer report", () => {
	const report = "背景材料。\n\n**结论：**尚缺一张发票。\n\n- 详细依据";
	expect(taskBrief({ ...task, result: report })).toBe("尚缺一张发票。");
	expect(taskBrief({ ...task, result: `${report}\n结论：已收齐。` })).toBeNull();
	for (const result of [
		null,
		task.title,
		"第一张。第二张。第三张。",
		"背景\n\n第二段",
		"说明".repeat(100),
		"```\n结论：示例\n```",
	])
		expect(taskBrief({ ...task, result })).toBeNull();
});

test("progress stays on the timeline when a report has no independent conclusion", () => {
	const item: ItemDetail = {
		...task,
		result: "背景材料。\n\n第一张发票的详细记录。",
		steps: [{ kind: "tool", at, detail: { label: "已读取发票" } }],
	};
	expect(taskBrief(item)).toBeNull();
	expect(taskBrief({ ...item, result: null })).toBeNull();
	expect(taskBrief({ ...item, result: task.result })).toBe(task.result);
	const active: ItemDetail = {
		...item,
		state: "running",
		endedAt: null,
		result: null,
		activity: { at, currentLabel: "正在核对第三张", currentTool: "read_file", lastError: null },
	};
	expect(taskBrief(active)).toBeNull();
});

test("failures and pending actions never become success briefs", () => {
	expect(taskBrief({ ...task, state: "failed" })).toBeNull();
	expect(taskBrief({ ...task, state: "waiting_user" })).toBeNull();
});

test("raw calls, arguments and file paths are not progress labels", () => {
	for (const label of [
		"read_file",
		"search(query)",
		"ls --all",
		"path: /tmp",
		"cat /tmp/file",
		"query=test",
		'{"path":"test"}',
	])
		expect(taskStatement(label, task.title)).toBeNull();
});
