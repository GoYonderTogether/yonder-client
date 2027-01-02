import type { Message } from "@yonder/protocol";
import { expect, test } from "vitest";
import { groupMessages } from "./index.ts";
import { emptyRowReason } from "./rendered-row.ts";

const base: Message = {
	id: "msg_1",
	conversationId: "cnv_1",
	senderId: "bot_1",
	senderKind: "bot",
	type: "text",
	body: "",
	attachments: [],
	replyToId: null,
	createdAt: "2026-12-01T00:00:00Z",
	editedAt: null,
	streaming: false,
	version: 1,
};

test("a bot text row with nothing in it draws nothing", () => {
	expect(emptyRowReason(base)).toBe("no-content");
	expect(emptyRowReason({ ...base, body: "  \n" })).toBe("no-content");
	expect(emptyRowReason({ ...base, streaming: true })).toBe("no-content");
});

test("every kind of content keeps its row", () => {
	const kept: Partial<Message>[] = [
		{ body: "你好" },
		{ attachments: [{ id: "att_1" }] as never },
		{ reaction: "👍" },
		{ friendRequestId: "fr_1" },
		{ connectorRequestId: "cqr_1" },
		{ questionCard: { question: "?", options: [] } as never },
		{ options: ["a"] },
		{ memberCard: { handle: "zoran" } },
		{ scheduleNotice: { id: "sch_1", title: "t", reason: "r" } },
		{ burstNotice: { reason: "r" } },
		{ run: { id: "run_1", conversationId: "cnv_1", messageId: "msg_1", userMessageId: "msg_0", status: "failed" } },
		{ type: "task_notice", taskNotice: { id: "run_2", title: "t", status: "completed" } },
	];
	for (const extra of kept) expect(emptyRowReason({ ...base, ...extra })).toBeNull();
});

test("a recalled row keeps its own line", () => {
	expect(emptyRowReason({ ...base, recalled: { at: "2026-12-01T00:00:00Z", by: "sender" } })).toBeNull();
});

test("an agent card or a recording note counts only where the surface can draw it", () => {
	const card = { ...base, cardId: "acd_1" };
	expect(emptyRowReason(card)).toBe("no-content");
	expect(emptyRowReason(card, { agentCards: true })).toBeNull();
	expect(emptyRowReason({ ...card, cardId: "not/a/card" }, { agentCards: true })).toBe("no-content");
	const note = { ...base, meeting: { id: "mtg_1", title: "t" } };
	expect(emptyRowReason(note)).toBe("no-content");
	expect(emptyRowReason(note, { recordingNotes: true })).toBeNull();
});

test("a system row needs a sentence in the reader's language", () => {
	const event = {
		event: "model_fallback",
		providerName: "A",
		model: "m",
		fallbackProviderName: "B",
		fallbackModel: "n",
		reason: "r",
		until: "2026-12-02T00:00:00Z",
	} as never;
	const row: Message = { ...base, type: "system", system: event };
	expect(emptyRowReason(row, { systemText: () => "已切换" })).toBeNull();
	expect(emptyRowReason(row, { systemText: () => "" })).toBe("no-system-sentence");
	const { system: _dropped, ...withoutEvent } = row;
	expect(emptyRowReason(withoutEvent, { systemText: () => "已切换" })).toBe("no-system-sentence");
	// A surface that gives no wording cannot judge a system row, so the row stays.
	expect(emptyRowReason(withoutEvent)).toBeNull();
});

const questionCard = {
	state: "answered",
	version: 2,
	answerMessageId: "answer",
	questions: [{ id: "day", question: "哪天？", kind: "single", options: [{ id: "a", label: "周三", imageId: "pic" }] }],
	answers: [{ questionId: "day", optionIds: ["a"] }],
} satisfies NonNullable<Message["questionCard"]>;
const card = { ...base, questionCard };
const answer: Message = {
	...base,
	id: "answer",
	senderKind: "person",
	senderId: "owner",
	body: "周三",
	questionReply: { question: "哪天？" },
	replyToId: card.id,
	createdAt: "2026-12-01T00:06:00Z",
};

test("an answered card owns its linked reply even across other rows, with no orphan time", () => {
	const other = { ...base, id: "other", body: "准备好了" };
	expect(groupMessages([card, other, answer])).toEqual([{ run: [card, other] }]);
	expect(groupMessages([answer])).toEqual([{ run: [answer] }]);
	const { questionReply: _auto, ...manual } = answer;
	expect(groupMessages([card, manual]).at(-1)).toEqual({ run: [manual] });
});

test("multiple prompts, checkboxes and custom text match by IDs regardless of separators", () => {
	const choices: Message = {
		...card,
		questionCard: {
			...questionCard,
			questions: [
				{
					id: "day",
					kind: "multiple",
					question: "哪几天？",
					options: [
						{ id: "a", label: "周三" },
						{ id: "b", label: "周四" },
					],
				},
				{ id: "time", kind: "text", question: "时间？" },
			],
			answers: [
				{ questionId: "day", optionIds: ["a", "b"] },
				{ questionId: "time", text: "下午" },
			],
		},
	};
	const reply = { ...answer, body: "周三, 周四\n下午", questionReply: { question: "哪几天？\n时间？" } };
	expect(groupMessages([choices, reply])).toEqual([{ run: [choices] }]);
});

test("an incomplete or unrelated card never hides the only visible answer", () => {
	const changes: Partial<NonNullable<Message["questionCard"]>>[] = [
		{ state: "waiting" },
		{ setting: "system-permissions" },
		{ answers: [] },
		{ answerMessageId: "other" },
		{ answers: [{ questionId: "day", optionIds: ["unknown"] }] },
	];
	for (const patch of changes) {
		const original = { ...card, questionCard: { ...questionCard, ...patch } };
		expect(groupMessages([original, answer]).at(-1)).toEqual({ run: [answer] });
	}
	for (const extra of [
		{ replyToId: "another" },
		{ conversationId: "another" },
		{ reaction: "👍" },
		{ sendFailed: true },
		{ editedAt: "2026-12-01T00:08:00Z" },
		{ inRecording: { meetingId: "meeting", serverAtMs: 1, transcriptThroughMs: 0 } },
		{ taskSession: { id: "task", title: "安排" } },
	]) {
		const row = { ...answer, ...extra };
		expect(groupMessages([card, row], false, { taskSessions: true }).at(-1)).toEqual({ run: [row] });
	}
});

test("follow-up actions keep their original quote, stop or retry target", () => {
	const run = { id: "run", conversationId: base.conversationId, messageId: "next", userMessageId: answer.id };
	const task = { kind: "item" as const, id: "task", title: "安排" };
	const rows: Message[] = [
		{ ...base, id: "next", replyToId: answer.id, body: "好" },
		{ ...base, id: "next", run: { ...run, status: "failed", failureReason: "model_unavailable" } },
		{ ...base, id: "next", run: { ...run, status: "queued", failureReason: "waiting_model" } },
		{ ...base, id: "next", run: { ...run, status: "completed", activity: [{ label: task.title, ref: task }] } },
	];
	for (const row of rows) expect(groupMessages([card, answer, row])).toContainEqual({ run: [answer] });
	const followup: Message = { ...base, id: "next", body: "好的", run: { ...run, status: "completed" } };
	expect(groupMessages([card, answer, followup])).toEqual([{ run: [card, followup] }]);
});
