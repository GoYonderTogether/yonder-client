import type { Message } from "@yonder/protocol";
import { expect, test } from "vitest";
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
