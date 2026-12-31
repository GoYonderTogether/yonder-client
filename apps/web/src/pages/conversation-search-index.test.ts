import { groupMessages } from "@yonder/chat-model";
import type { Attachment, Message } from "@yonder/protocol";
import { expect, test } from "vitest";
import { allCategories, indexConversation, searchConversation } from "./conversation-search-index.ts";

function row(id: string, body: string | null, extra: Partial<Message> = {}): Message {
	return {
		id,
		body,
		senderKind: "bot",
		senderId: "bot",
		type: "text",
		attachments: [],
		conversationId: "chat",
		replyToId: null,
		createdAt: "2026-01-01T00:00:00Z",
		editedAt: null,
		streaming: false,
		version: 1,
		...extra,
	};
}

const image: Attachment = { id: "photo", kind: "image", name: "photo.png", size: 25, mimeType: "image/png" };
const file: Attachment = { id: "report", kind: "file", name: "data.json", size: 14, mimeType: "application/json" };

test("a cached Bot event has no transcript row or candidates, even with files or links", () => {
	const event = row("event", '{"connectors":[{"url":"https://hidden.invalid"}]}', {
		clientNonce: "connector:activity",
		attachments: [file, image],
	});
	expect(groupMessages([event])).toEqual([]);
	for (const kind of allCategories) expect(indexConversation([event], kind)).toEqual([]);
});

test("single symbols search literal JSON and code from either participant without interpreting them as events", () => {
	const json = '{"connectors":[{"工具":"🙂"}]}';
	const messages = [
		row("event", json, { clientNonce: "connector:activity" }),
		row("paste", json, { senderKind: "person", senderId: "owner", clientNonce: "connector:activity" }),
		row("reply", `\`\`\`json\n${json}\n\`\`\``),
	];
	const index = indexConversation(messages);
	for (const symbol of new Set(json)) {
		expect(searchConversation(index, symbol).map((c) => c.message.id)).toEqual(["reply", "paste"]);
	}
	expect(searchConversation(index, "c", "owner").map((c) => c.message.id)).toEqual(["paste"]);
});

test("only the rendered message can contribute text, never tool activity, hidden bodies or audio filenames", () => {
	const hidden = "§";
	const index = indexConversation([
		row("recalled", hidden, { recalled: { at: "now", by: "sender" } }),
		row("system", hidden, { type: "system" }),
		row("task", hidden, { type: "task_notice" }),
		row("invite", hidden, { friendRequestId: "friend" }),
		row("channel", hidden, { channelAttemptId: "id" }),
		row("audio", hidden, {
			voice: { durationMs: 50, transcription: "pending" },
			attachments: [{ ...file, kind: "audio", name: hidden }],
		}),
		row("question", hidden, {
			questionCard: {
				state: "open",
				version: 1,
				questions: [{ id: "q", kind: "text", question: "你的意见", imageId: image.id }],
			},
			attachments: [image],
		}),
		row("reply", "已完成", {
			run: {
				id: "run",
				messageId: "reply",
				userMessageId: "user",
				conversationId: "chat",
				status: "completed",
				activity: [{ label: hidden, sources: [{ title: hidden, url: "https://hidden.invalid" }] }],
			},
		}),
		row("receipt", hidden),
		row("delivery", "送达", {
			replyToId: "receipt",
			outwardRequest: { id: "r", result: true, state: "answered", expiresAt: "now" },
		}),
	]);
	expect(index.map((c) => c.text.trim())).toEqual(["你的意见", "已完成", "送达"]);
	expect(searchConversation(index, hidden)).toEqual([]);
});

test("file names and link destinations stay separate from the message and visible recording title", () => {
	const items = [
		row("report", "请看 [资料](https://example.org)", { attachments: [file, image] }),
		row("meeting", null, { meeting: { id: "note", title: "周会", transcriptPreview: "隐藏" } }),
	];
	const all = indexConversation(items);
	expect(
		searchConversation(all, ".")
			.map((c) => c.category)
			.sort(),
	).toEqual(["file", "image", "links"]);
	expect(searchConversation(all, "隐藏")).toEqual([]);
	const words = indexConversation(items, "messages");
	expect(searchConversation(words, ".")).toEqual([]);
	expect(words.map((c) => c.text.trim())).toEqual(["请看 资料", "周会"]);
});

test("unparseable HTTP literals stay in the text and never become link results", () => {
	const items = [row("literal", "http://% https://localhost:99999")];
	expect(indexConversation(items, "links")).toEqual([]);
	for (const literal of ["http://%", "https://localhost:99999"])
		expect(searchConversation(indexConversation(items, "messages"), literal)).toHaveLength(1);
});

test("voice metadata only hides text when the entry actually plays audio instead", () => {
	const voice = { durationMs: 50, transcription: "pending" } as const;
	const audio: Attachment = { ...file, kind: "audio", name: "clip.mp3" };
	const index = indexConversation([
		row("old", "旧消息", { voice }),
		row("mixed", "有文件", { voice, attachments: [audio, file] }),
		row("pending", "隐藏", { voice, attachments: [audio] }),
		row("done", "转写", { voice: { ...voice, transcription: "completed" }, attachments: [audio] }),
	]);
	expect(index.map((c) => c.text.trim())).toEqual(["旧消息", "有文件", "data.json", "转写"]);
});

test("shared minutes and merged chats are discoverable by type, author and recipient-visible words", () => {
	const sharedMinutes = { title: "骑行路线踏勘", authorName: "周远", startedAt: 0, endedAt: null };
	const minutes = row("minutes", "东湖绿道", { sharedMinutes, senderId: "lin" });
	const hidden = row("recalled", "不能读取", { sharedMinutes, recalled: { by: "sender", at: "now" } });
	const merged = row("merged", "周远：安全帽记得带上。", {
		forwardedMessages: [{ senderName: "周远", createdAt: "now", body: "安全帽记得带上。", attachmentIds: [] }],
		attachments: [file],
	});
	const items = [minutes, hidden, merged];
	for (const query of ["周远", "路线", "东湖"])
		expect(searchConversation(indexConversation(items, "minutes"), query).map((m) => m.message.id)).toEqual([
			"minutes",
		]);
	expect(searchConversation(indexConversation(items), "周远", "lin")).toHaveLength(1);
	expect(indexConversation(items, "history").map((m) => m.message.id)).toEqual(["merged"]);
	expect(indexConversation(items, "file").map((m) => m.message.id)).toEqual(["merged"]);
	expect(searchConversation(indexConversation(items), "不能读取")).toEqual([]);
});
