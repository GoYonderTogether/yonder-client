import { QueryClient } from "@tanstack/react-query";
import type { Message } from "@yonder/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { type OutboxRecord, outgoingMessage } from "../hooks/chat-outbox.ts";
import { keys } from "../query/keys.ts";
import { clearChatCache, outboxCacheKey } from "../storage/chat-cache.ts";
import { discardMedia, loadMedia } from "../storage/media-cache.ts";
import { updateMessage } from "./message-cache.ts";
import { stageSentPreviews } from "./sent-previews.ts";

const read = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("../storage/chat-cache.ts", async (original) => ({
	...(await original<typeof import("../storage/chat-cache.ts")>()),
	readChatCache: read,
}));

const request = { clientNonce: "same", type: "text", body: "" } as const;
const submitted = new Blob(["jpeg"], { type: "image/jpeg" });
const upload = {
	id: "uploaded",
	kind: "image",
	name: "photo.jpg",
	mimeType: submitted.type,
	size: submitted.size,
} as const;
const resource = { attachmentId: upload.id };
const local = outgoingMessage("room", "alice", {
	...request,
	attachments: [{ ...upload, id: "temporary", name: "source.heic", mimeType: "image/heic", size: 500 }],
});
const record: OutboxRecord = {
	message: local,
	request,
	stage: "submitted",
	files: [
		{
			nonce: "optimized",
			blob: submitted,
			kind: "image",
			name: upload.name,
			mimeType: upload.mimeType,
			uploaded: upload,
		},
	],
};
const receipt = { ...local, id: "server", version: 1, pending: false, attachments: [upload] };
const remote = { sign: vi.fn(async () => ({ url: null })), local: vi.fn(async () => new Blob(["remote"])) };

function delayedRecord() {
	let resolve!: (value: OutboxRecord) => void;
	const promise = new Promise<OutboxRecord>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

afterEach(() => {
	discardMedia("alice", [resource]);
	vi.clearAllMocks();
});

test("the first realtime thumbnail waits for the prepared upload, not the source or network", async () => {
	const lookup = delayedRecord();
	read.mockReturnValueOnce(lookup.promise);
	const client = new QueryClient();
	client.setQueryData(keys.me(), { member: { id: "alice" } });
	client.setQueryData(keys.messages.latest("room"), { pages: [{ items: [local] }], pageParams: [undefined] });
	updateMessage(client, receipt);
	const first = loadMedia("alice", resource, "thumb", remote);
	updateMessage(client, receipt);
	expect(read).toHaveBeenCalledExactlyOnceWith(outboxCacheKey("alice", "room", "same"));
	lookup.resolve(record);
	expect((await first)?.blob).toBe(submitted);
	expect(remote.sign).not.toHaveBeenCalled();
	client.clear();
});

test.each(["discard", "switch", "http"])("pending lookup cannot override %s", async (action) => {
	const lookup = delayedRecord();
	read.mockReturnValueOnce(lookup.promise);
	stageSentPreviews("alice", receipt);
	const first = loadMedia("alice", resource, "thumb", remote);
	if (action === "switch") await clearChatCache();
	if (action === "discard") discardMedia("alice", [resource]);
	if (action === "http") stageSentPreviews("alice", receipt, record);
	lookup.resolve(record);
	expect((await first)?.blob).toBe(action === "http" ? submitted : undefined);
	expect(remote.sign).not.toHaveBeenCalled();
});

test.each([
	["sender", { ...receipt, senderId: "bob" }],
	["bot", { ...receipt, senderKind: "bot" as const }],
	["room", { ...receipt, conversationId: "elsewhere" }],
	["nonce", { ...receipt, clientNonce: "other" }],
	["id", { ...receipt, attachments: [{ ...upload, id: "other" }] }],
	["size", { ...receipt, attachments: [{ ...upload, size: 500 }] }],
	["format", { ...receipt, attachments: [{ ...upload, mimeType: "image/heic" }] }],
] satisfies [string, Message][])("does not expose the file for a mismatched %s", async (_, message) => {
	stageSentPreviews("alice", message, record);
	expect(await loadMedia("alice", { attachmentId: message.attachments[0]?.id ?? "" }, "thumb")).toBeUndefined();
});

test("an unmatched local lookup still allows the actual attachment to download", async () => {
	read.mockResolvedValueOnce({ ...record, stage: "refused" });
	stageSentPreviews("alice", receipt);
	const result = await loadMedia("alice", resource, "thumb", remote);
	expect(await result?.blob.text()).toBe("remote");
	expect(remote.sign).toHaveBeenCalledOnce();
});
