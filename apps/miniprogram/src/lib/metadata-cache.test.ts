import Taro from "@tarojs/taro";
import type { Message, MessagePage } from "@yonder/protocol";
import { beforeEach, expect, test, vi } from "vitest";
import { metadataKey, readSnapshot, updateMetadataForEvent, writeSnapshot } from "./metadata-cache";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@tarojs/taro", () => ({
	default: {
		getStorageSync: vi.fn((key: string) => store.get(key)),
		getStorageInfoSync: vi.fn(() => ({ keys: [...store.keys()] })),
		setStorageSync: vi.fn((key: string, value: unknown) => store.set(key, value)),
		removeStorageSync: vi.fn((key: string) => store.delete(key)),
	},
}));

beforeEach(() => {
	store.clear();
	vi.clearAllMocks();
});

function fill(kind: "messages" | "device-file") {
	return Array.from({ length: 40 }, (_, i) => {
		const key = metadataKey("owner", kind, "sample", String(i));
		store.set(key, { data: i, savedAt: 40 - i });
		return key;
	});
}

test.each(["messages", "device-file"] as const)("repeated %s updates avoid reading unrelated pages", (kind) => {
	const [current] = fill(kind);
	fill(kind === "messages" ? "device-file" : "messages");
	for (let i = 1; i <= 20; i++) writeSnapshot(current, i);
	expect(Taro.setStorageSync).toHaveBeenCalledTimes(20);
	expect(Taro.removeStorageSync).not.toHaveBeenCalled();
	expect(store.get(current)).toMatchObject({ data: 20 });
	expect(Taro.getStorageSync).toHaveBeenCalledTimes(0);
});

test.each(["messages", "device-file"] as const)("a 41st %s page evicts only the oldest in that group", (kind) => {
	const pages = fill(kind);
	fill(kind === "messages" ? "device-file" : "messages");
	const key = metadataKey("owner", kind, "new");
	writeSnapshot(key, "latest");
	expect(Taro.getStorageSync).toHaveBeenCalledTimes(40);
	expect(Taro.removeStorageSync).toHaveBeenCalledExactlyOnceWith(pages.at(-1));
	expect(Taro.setStorageSync).toHaveBeenCalledTimes(1);
	expect(store.get(key)).toMatchObject({ data: "latest" });
	expect(store.size).toBe(80);
});

test("an oversized store discards invalid and unreadable snapshots first", () => {
	const pages = fill("messages");
	const broken = metadataKey("owner", "messages", "broken");
	store.set(broken, { savedAt: "unknown" });
	vi.mocked(Taro.getStorageSync).mockImplementationOnce(() => {
		throw new Error("read failed");
	});
	writeSnapshot(metadataKey("owner", "messages", "new"), "latest");
	expect(Taro.getStorageSync).toHaveBeenCalledTimes(41);
	expect(Taro.removeStorageSync).toHaveBeenCalledTimes(2);
	expect(Taro.setStorageSync).toHaveBeenCalledTimes(1);
	expect(store.has(pages[0])).toBe(false);
	expect(store.has(broken)).toBe(false);
	expect(store.has(pages[39])).toBe(true);
	expect(store.size).toBe(40);
});

test("secret entries stay out of small snapshots even when the inventory is unavailable", () => {
	const key = metadataKey("owner", "timeline");
	const secret = { type: "entry", entry: { id: "hidden", visibility: "secret" } };
	const data = { items: [{ blocks: [secret] }], nextCursor: null };
	writeSnapshot(key, data);
	const safe = { data: { items: [], nextCursor: null }, savedAt: 0 };
	expect(store.get(key)).toEqual(safe);
	vi.mocked(Taro.getStorageInfoSync).mockImplementationOnce(() => {
		throw new Error("inventory unavailable");
	});
	writeSnapshot(key, data);
	expect(Taro.setStorageSync).toHaveBeenCalledTimes(2);
	expect(store.get(key)).toEqual(safe);
});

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
