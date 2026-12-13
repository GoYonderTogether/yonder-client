import { choiceCardView } from "@yonder/chat-model";
import type { AgentCard } from "@yonder/protocol";
import { expect, test } from "vitest";
import { newerCard, previewHeightLines } from "./agent-card-view";

const options = [
	{ id: "group-confirm", label: "执行" },
	{ id: "group-cancel", label: "不执行" },
];
const card = (extra: Partial<AgentCard> = {}): AgentCard => ({
	id: "crd_1",
	kind: "confirm",
	state: "open",
	title: "爬山群",
	body: { type: "choices", options },
	version: 1,
	...extra,
});

test("an open card shows its question and lets each action be tapped by ID", () => {
	const view = choiceCardView(card(), true);
	expect(view).toMatchObject({ question: "爬山群", result: undefined, selected: null });
	expect(view?.options).toEqual(options);
	expect(view?.canChoose("group-confirm")).toBe(true);
	expect(view?.canChoose("没有这一项")).toBe(false);
});

test("a card answered shows the choice and what became of it, and nothing can be tapped", () => {
	const view = choiceCardView(
		card({
			state: "done",
			result: "没有执行：你现在不是这个群的群主",
			body: { type: "choices", options, selected: "group-confirm" },
		}),
		true,
	);
	expect(view?.result).toBe("没有执行：你现在不是这个群的群主");
	expect(view?.selected).toBe("group-confirm");
	expect(view?.canChoose("group-confirm")).toBe(false);
});

test("an answer hides only the redundant label, keeping a failure or waiting explanation", () => {
	const answered = card({ state: "done", body: { type: "choices", options, selected: "group-confirm" } });
	expect(choiceCardView({ ...answered, result: "执行" }, true)?.result).toBeUndefined();
	expect(choiceCardView({ ...answered, result: "执行", failure: "操作失败" }, true)?.result).toBe("操作失败");
	expect(choiceCardView({ ...answered, result: "等待恢复后执行" }, true)?.result).toBe("等待恢复后执行");
});

test("nothing can be tapped while disconnected or while an answer is in flight", () => {
	expect(choiceCardView(card(), false)?.canChoose("group-confirm")).toBe(false);
});

test("a kind with no choices is not drawn", () => {
	expect(choiceCardView(card({ body: { type: "list", items: [{ id: "a", title: "A" }] } }), true)).toBeNull();
	expect(choiceCardView(card({ body: undefined }), true)).toBeNull();
});

test("a late older update never undoes a newer card", () => {
	const newer = card({ version: 3, state: "done" });
	expect(newerCard(newer, card({ version: 2 }))).toBe(newer);
	expect(newerCard(card({ version: 1 }), newer)).toBe(newer);
	expect(newerCard(null, newer)).toBe(newer);
});

test("a confirm card carries the server's Markdown list before the answers, open and answered", () => {
	const targets = "删除以下 2 项：\n\n- 会议录音：周一例会\n- 记忆文件夹：客户跟进";
	const preview = { kind: "markdown", text: targets } as const;
	expect(choiceCardView(card({ preview }), true)?.preview).toBe(targets);
	expect(choiceCardView(card({ state: "done", result: "已删除 2 项", preview }), true)?.preview).toBe(targets);
});

test("a card with no preview, or a preview that is not Markdown, has nothing to list", () => {
	expect(choiceCardView(card(), true)?.preview).toBeUndefined();
	expect(choiceCardView(card({ preview: { kind: "profile", displayName: "Owner" } }), true)?.preview).toBeUndefined();
});

test("a preview scrolls only when it outgrows the card, and never above the cap", () => {
	expect(previewHeightLines("- 周一例会")).toBeNull();
	expect(previewHeightLines(Array.from({ length: 6 }, (_, i) => `- 第 ${i} 项`).join("\n"))).toBeNull();
	expect(previewHeightLines(Array.from({ length: 40 }, (_, i) => `- 第 ${i} 项`).join("\n"))).toBe(12);
	expect(previewHeightLines(Array.from({ length: 100 }, (_, i) => `- 第 ${i} 项`).join("\n"))).toBe(12);
});

test("a preview of long Chinese names wraps, so it scrolls sooner than its line count suggests", () => {
	const long = Array.from({ length: 10 }, (_, i) => `- 客户跟进会议录音 ${i} 号文件的全部转写与会话纪要`);
	expect(previewHeightLines(long.join("\n"))).toBe(12);
});
