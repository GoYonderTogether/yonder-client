import type { Conversation, ItemDetail, Message } from "@yonder/protocol";
import { expect, test } from "vitest";
import { focusAnchor, relatedMessages } from "./item-focus.ts";

const row = (id: string, attrs: Partial<Message> = {}) =>
	({
		id,
		createdAt: id,
		conversationId: "main",
		type: "text",
		body: "same institution",
		attachments: [],
		...attrs,
	}) as Message;
const item = {
	id: "task",
	botMemberId: "bot",
	relatedMessages: [row("1"), row("3", { conversationId: "private" })],
} as ItemDetail;
const main = { id: "main", kind: "direct", members: [{ memberId: "bot", kind: "bot" }] } as Conversation;
test("explicit source links and replies survive, neighboring messages and recalls never leak", () => {
	const history = [
		row("1"),
		row("2"),
		row("4", { replyToId: "1" }),
		row("5", { replyToId: "4", recalled: { by: "sender", at: "6" } }),
	];
	const visible = relatedMessages(item, history);
	expect(visible.map((m) => m.id)).toEqual(["1", "3", "4"]);
	expect(focusAnchor(item, main, visible)?.id).toBe("4");
	expect(focusAnchor({ ...item, archived: true }, main, visible)).toBeUndefined();
	expect(focusAnchor({ ...item, botMemberId: "other" }, main, visible)).toBeUndefined();
	expect(focusAnchor(item, main, [row("3", { conversationId: "private" })])).toBeUndefined();
});

test("a silent follow-up survives refresh, partial local history and an unrelated message", () => {
	const followup = row("6", { body: "Please include Friday as well." });
	const linked = { ...item, relatedMessages: [row("1"), followup] };
	expect(relatedMessages(linked, []).map((m) => m.id)).toEqual(["1", "6"]);
	expect(relatedMessages(linked, [row("5"), followup]).map((m) => m.id)).toEqual(["1", "6"]);
	expect(focusAnchor(linked, main, relatedMessages(linked, []))?.id).toBe("6");
});
