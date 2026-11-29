import type { Message, MessagePage } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { metadataKey, readSnapshot, updateMetadataForEvent, writeSnapshot } from "./metadata-cache";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@tarojs/taro", () => ({
	default: {
		getStorageSync: (key: string) => store.get(key),
		getStorageInfoSync: () => ({ keys: [...store.keys()] }),
		setStorageSync: (key: string, value: unknown) => store.set(key, value),
		removeStorageSync: (key: string) => store.delete(key),
	},
}));

const row = (id: string, createdAt: string): Message => ({
	id,
	conversationId: "chat",
	senderId: "member",
	senderKind: "person",
	type: "text",
	body: id,
	attachments: [],
	replyToId: null,
	createdAt,
	editedAt: null,
	streaming: false,
	version: 1,
});
const page = (...items: Message[]): MessagePage => ({ items, nextCursor: "older", hasMore: true });

test("a moved Bot reply enters the latest snapshot and leaves its former page", () => {
	const first = row("first", "2026-11-28T20:00:00Z");
	const partial: Message = {
		...row("bot-reply", "2026-11-28T20:00:01Z"),
		senderId: "bot",
		senderKind: "bot",
		streaming: true,
	};
	const second = row("second", "2026-11-28T20:00:02Z");
	const settled = {
		...partial,
		streaming: false,
		version: 2,
		createdAt: "2026-11-28T20:00:03Z",
		replyToId: first.id,
		replyTo: { id: first.id, senderId: first.senderId, snippet: first.id },
	};
	const latest = metadataKey("owner", "messages", "chat");
	const formerPage = metadataKey("owner", "messages", "chat", "cursor");
	const earlier = metadataKey("owner", "messages", "chat", "earliest");
	const other = metadataKey("other", "messages", "chat");
	writeSnapshot(latest, page(second));
	writeSnapshot(formerPage, page(first, partial));
	writeSnapshot(earlier, page(first));
	writeSnapshot(other, page(partial));

	updateMetadataForEvent(
		"owner",
		{ type: "message.updated", message: settled, eventId: "updated", at: settled.createdAt },
		vi.fn(),
		vi.fn(),
	);

	expect(readSnapshot(latest)).toEqual({ data: page(second, settled), savedAt: 0 });
	expect(readSnapshot(formerPage)).toEqual({ data: page(first), savedAt: 0 });
	expect(readSnapshot(earlier)).toMatchObject({ data: page(first), savedAt: expect.any(Number) });
	expect(readSnapshot(earlier)?.savedAt).toBeGreaterThan(0);
	expect(readSnapshot(other)?.data).toEqual(page(partial));
});
