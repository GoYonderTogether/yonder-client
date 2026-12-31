// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { outboxCacheKey } from "@yonder/ui-data";
import { beforeEach, expect, test, vi } from "vitest";
import { canAttachFile, useChatDraft } from "./use-chat-draft.ts";
import { useDirectAttachmentSend } from "./use-direct-attachment-send.ts";
import { useFrameChat } from "./use-frame-chat.ts";

const frame = vi.hoisted(() => ({
	enqueue: vi.fn(),
	sendToItem: vi.fn(),
	items: [] as Array<Record<string, string>>,
}));
vi.mock("./use-new-task-model.ts", () => ({ useNewTaskModel: () => ({}) }));
vi.mock("../lib/platform.ts", () => ({ isDesktopExperience: () => false }));
vi.mock("../lib/notification-permission.ts", () => ({ notificationSendCallback: () => undefined }));

const backup = vi.hoisted(() => vi.fn<() => Promise<void>>());
const cache = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useApi: () => ({}),
	useItemSession: () => ({}),
	useDataQueryClient: () => ({ getQueryData: () => null }),
	useMessages: () => ({ data: { pages: [{ items: frame.items }] } }),
	useSendMessage: () => ({ enqueue: frame.enqueue, sendToItem: frame.sendToItem }),
	useCreateItem: () => ({ isPending: false }),
	useCompactConversation: () => ({}),
	useConnectors: () => ({}),
	readChatCache: async (key: string) => cache.get(key),
	writeChatCache: async (key: string, value: unknown) => {
		if (key.startsWith("direct-attachment-upload:")) await backup();
		cache.set(key, value);
	},
	updateChatCache: async (key: string, update: (value: unknown) => unknown) => {
		const value = update(cache.get(key));
		if (value === undefined) cache.delete(key);
		else cache.set(key, value);
		return value;
	},
}));

const uploadKey = "direct-attachment-upload:alice:one";
const photo = new File(["raw image"], "photo.png", { type: "image/png" });
const document = new File(["notes"], "notes.txt", { type: "text/plain" });
beforeEach(() => cache.clear());

function chat(send = vi.fn()) {
	return renderHook(
		({ conversation }) => ({
			draft: useChatDraft("alice", conversation),
			direct: useDirectAttachmentSend({ owner: "alice", conversation, send, knownNonce: () => false }),
		}),
		{ initialProps: { conversation: "one" } },
	);
}

test("a failed local handoff restores and retries the same attachment batch without changing the composer draft", async () => {
	const send = vi.fn().mockResolvedValue({}).mockRejectedValueOnce(new Error("storage full"));
	const first = chat(send);
	await waitFor(() => expect(first.result.current.draft.loaded && first.result.current.direct.ready).toBe(true));
	act(() => {
		first.result.current.draft.setText("still being edited");
		first.result.current.draft.addFiles([document]);
		first.result.current.direct.send([photo], false);
		first.result.current.direct.send([photo], false);
	});
	await waitFor(() => expect(first.result.current.direct.failed).toBe(true));
	expect(send).toHaveBeenCalledOnce();
	expect(cache.get(uploadKey)).toMatchObject({ files: [{ blob: photo }], nonce: expect.any(String) });
	const firstRequest = send.mock.calls[0]?.[0];
	first.unmount();

	const restored = chat(send);
	await waitFor(() => expect(restored.result.current.direct.failed).toBe(true));
	act(() => restored.result.current.direct.retry());
	await waitFor(() => expect(restored.result.current.direct.failed).toBe(false));
	expect(send).toHaveBeenLastCalledWith(firstRequest);
	expect(cache.has(uploadKey)).toBe(false);
	expect(restored.result.current.draft.text).toBe("still being edited");
	expect(restored.result.current.draft.files).toMatchObject([{ name: document.name }]);
});

test("a direct send hands off the original Blob to its conversation even if the user opens another chat", async () => {
	let saved: (() => void) | undefined;
	const send = vi.fn().mockImplementation(
		() =>
			new Promise<void>((resolve) => {
				saved = resolve;
			}),
	);
	const { result, rerender } = chat(send);
	await waitFor(() => expect(result.current.direct.ready).toBe(true));
	const oldSend = result.current.direct.send;
	act(() => oldSend([photo], true));
	expect(send).toHaveBeenCalledWith({
		type: "text",
		body: "",
		recordingId: null,
		clientNonce: expect.any(String),
		files: [expect.objectContaining({ name: photo.name, blob: photo, optimize: false })],
	});
	rerender({ conversation: "two" });
	act(() => saved?.());
	await waitFor(() => expect(result.current.direct.ready).toBe(true));
	act(() => oldSend([photo], true));
	expect(send).toHaveBeenCalledOnce();
	expect(result.current.direct.failed).toBe(false);
});

test("oversized compressible images can be queued; oversized documents and original images cannot", async () => {
	const bytes = new Uint8Array(50 * 1024 * 1024 + 1);
	expect(canAttachFile(new File([bytes.subarray(0, -1)], "video.mp4", { type: "video/mp4" }))).toBe(true);
	const large = new File([bytes], "large.png", { type: "image/png" });
	const send = vi.fn().mockResolvedValue(undefined);
	const { result } = chat(send);
	await waitFor(() => expect(result.current.direct.ready).toBe(true));
	act(() => result.current.direct.send([new File([bytes], "notes.txt", { type: "text/plain" })], false));
	expect(result.current.direct.error).toBe("");
	act(() => result.current.direct.send([large], true));
	expect(result.current.direct.error).toBe("");
	expect(send).not.toHaveBeenCalled();

	act(() => result.current.direct.send([large], false));
	expect(send).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ files: [expect.objectContaining({ blob: large, optimize: true })] }),
	);
});

function frameChat() {
	type Context = Parameters<typeof useFrameChat>[0];
	return renderHook(
		(personId) =>
			useFrameChat({
				personId,
				conversation: { id: "one", kind: "group", members: [] } as unknown as Context["conversation"],
				meeting: {} as Context["meeting"],
				task: null,
				localContext: null,
				onCreated: vi.fn(),
			}),
		{ initialProps: "alice" },
	);
}

test.each(["history", "realtime"])("%s: a peer's nonce cannot acknowledge a failed attachment", async (order) => {
	frame.items = [];
	frame.enqueue.mockReset().mockRejectedValueOnce(new Error("handoff failed"));
	const first = frameChat();
	await waitFor(() => expect(first.result.current.directAttachments.ready).toBe(true));
	act(() => {
		first.result.current.draft.setText("my draft");
		first.result.current.draft.addFiles([document]);
		first.result.current.directAttachments.send([photo], false);
	});
	await waitFor(() => expect(first.result.current.directAttachments.failed).toBe(true));
	const request = frame.enqueue.mock.calls[0]?.[0];
	const peer = {
		id: "peer",
		conversationId: "one",
		senderKind: "person",
		senderId: "bob",
		clientNonce: request.clientNonce,
	};
	if (order === "history") first.unmount();
	frame.items = [peer];
	const chat = order === "history" ? frameChat() : first;
	chat.rerender("alice");
	await waitFor(() => expect(chat.result.current.directAttachments.ready).toBe(true));
	expect.soft(cache.get(uploadKey)).toMatchObject({ files: [{ blob: photo }] });
	expect(chat.result.current.directAttachments.failed).toBe(true);
	const staleRetry = chat.result.current.directAttachments.retry;
	frame.items.push({ ...peer, id: "own", senderId: "alice" });
	chat.rerender("alice");
	await waitFor(() => expect(cache.has(uploadKey)).toBe(false));
	expect(chat.result.current.directAttachments.failed).toBe(false);
	act(() => staleRetry());
	expect(frame.enqueue).toHaveBeenCalledOnce();
	expect(chat.result.current.draft.text).toBe("my draft");
	expect(chat.result.current.draft.files).toMatchObject([{ name: document.name }]);
});

test("switching accounts and reconnecting keeps the original file for just one successful retry", async () => {
	frame.items = [];
	frame.enqueue.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
	const chat = frameChat();
	await waitFor(() => expect(chat.result.current.directAttachments.ready).toBe(true));
	act(() => chat.result.current.directAttachments.send([photo], true));
	await waitFor(() => expect(chat.result.current.directAttachments.failed).toBe(true));
	const request = frame.enqueue.mock.calls[0]?.[0];
	const { retry, discard } = chat.result.current.directAttachments;
	chat.rerender("bob");
	await waitFor(() => expect(chat.result.current.directAttachments.ready).toBe(true));
	act(() => retry());
	expect(chat.result.current.directAttachments.failed).toBe(false);
	expect(chat.result.current.directAttachments.blocksSubmission()).toBe(false);
	expect(cache.has(uploadKey)).toBe(true);
	expect(frame.enqueue).toHaveBeenCalledOnce();
	const row = {
		id: "server",
		conversationId: "one",
		senderKind: "person",
		senderId: "alice",
		clientNonce: request.clientNonce,
	};
	frame.items = [
		{ ...row, id: `temp_${request.clientNonce}` },
		{ ...row, senderKind: "bot" },
		{ ...row, conversationId: "two" },
		{ ...row, clientNonce: "other" },
	];
	chat.rerender("alice");
	await waitFor(() => expect(chat.result.current.directAttachments.ready).toBe(true));
	expect(chat.result.current.directAttachments.failed).toBe(true);
	await act(async () => {
		discard();
		retry();
	});
	expect(cache.has(uploadKey)).toBe(true);
	expect(frame.enqueue).toHaveBeenCalledOnce();
	act(() => {
		chat.result.current.directAttachments.retry();
		chat.result.current.directAttachments.retry();
	});
	await waitFor(() => expect(cache.has(uploadKey)).toBe(false));
	expect(frame.enqueue).toHaveBeenCalledTimes(2);
	expect(frame.enqueue).toHaveBeenLastCalledWith(request);
});

test("a handoff already queued during a switch does not leave a second retry", async () => {
	frame.items = [];
	frame.enqueue.mockReset().mockRejectedValueOnce(new Error("handoff failed"));
	const chat = frameChat();
	await waitFor(() => expect(chat.result.current.directAttachments.ready).toBe(true));
	act(() => chat.result.current.directAttachments.send([photo], false));
	await waitFor(() => expect(chat.result.current.directAttachments.failed).toBe(true));
	const request = frame.enqueue.mock.calls[0]?.[0];
	chat.rerender("bob");
	await waitFor(() => expect(chat.result.current.directAttachments.ready).toBe(true));
	cache.set(outboxCacheKey("alice", "one", request.clientNonce), { request });
	chat.rerender("alice");
	await waitFor(() => expect(chat.result.current.directAttachments.ready).toBe(true));
	expect(cache.has(uploadKey)).toBe(false);
	expect(chat.result.current.directAttachments.failed).toBe(false);
});

test("discarding a failed batch prevents a racing retry", async () => {
	const send = vi.fn().mockRejectedValueOnce(new Error("offline"));
	const { result } = chat(send);
	await waitFor(() => expect(result.current.direct.ready).toBe(true));
	act(() => result.current.direct.send([photo], false));
	await waitFor(() => expect(result.current.direct.failed).toBe(true));
	act(() => {
		result.current.direct.discard();
		result.current.direct.retry();
	});
	await waitFor(() => expect(result.current.direct.failed).toBe(false));
	expect(cache.has(uploadKey)).toBe(false);
	expect(send).toHaveBeenCalledOnce();
});

test("a failed backup warns about local storage and retains the original files through another handoff", async () => {
	backup.mockRejectedValueOnce(new Error("quota"));
	let complete!: () => void;
	const send = vi
		.fn()
		.mockRejectedValueOnce(new Error("handoff"))
		.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					complete = resolve;
				}),
		);
	const { result } = chat(send);
	await waitFor(() => expect(result.current.direct.ready).toBe(true));
	act(() => result.current.direct.send([photo, document], false));
	await waitFor(() => expect(result.current.direct.error).toBe("chat.cacheFailed"));
	expect(cache.has(uploadKey)).toBe(false);
	expect(result.current.direct.files).toMatchObject([{ blob: photo }, { blob: document }]);
	act(() => result.current.direct.retry());
	expect(result.current.direct.busy).toBe(true);
	expect(result.current.direct.files).toHaveLength(2);
	act(() => result.current.direct.discard());
	await act(async () => complete());
	expect(result.current.direct.busy).toBe(false);
	expect(result.current.direct.files).toBeUndefined();
	expect(result.current.direct.error).toBe("");
	expect(send).toHaveBeenCalledTimes(2);
	expect(send).toHaveBeenLastCalledWith(send.mock.calls[0]?.[0]);
});

test.each(["retry", "discard"] as const)(
	"a failed attachment holds later text and voice until %s without auto-sending",
	async (resolution) => {
		frame.items = [];
		frame.enqueue.mockReset().mockRejectedValueOnce(new Error("handoff")).mockResolvedValue(undefined);
		const { result } = frameChat();
		await waitFor(() => expect(result.current.directAttachments.ready && result.current.draft.loaded).toBe(true));
		act(() => result.current.draft.setText("still editable"));
		const before = result.current;
		act(() => result.current.directAttachments.send([photo], false));
		await waitFor(() => expect(result.current.directAttachments.failed).toBe(true));
		act(() => result.current.draft.setText("later text"));
		await act(async () => {
			await before.submit();
			await result.current.submit();
			await before.submitVoice({ text: "later voice", nonce: "voice" }, new AbortController().signal);
			await result.current.submitVoice({ text: "later voice", nonce: "voice" }, new AbortController().signal);
		});
		expect(frame.enqueue).toHaveBeenCalledOnce();
		expect(result.current.draft.text).toBe("later text");
		act(() => result.current.directAttachments[resolution]());
		await waitFor(() => expect(result.current.directAttachments.failed).toBe(false));
		expect(frame.enqueue).toHaveBeenCalledTimes(resolution === "retry" ? 2 : 1);
		expect(result.current.draft.text).toBe("later text");
		await act(async () => result.current.submit());
		expect(frame.enqueue.mock.calls.at(-1)?.[0]).toMatchObject({ body: "later text" });
		// Resolving the attachment does not discard or auto-send the waiting voice draft.
		const waiting = { text: "later voice", nonce: "voice" };
		expect(result.current.draft.unsentVoice?.spoken).toEqual(waiting);
		const sent = frame.enqueue.mock.calls.length;
		await act(async () =>
			result.current.submitVoice({ text: "another voice", nonce: "other" }, new AbortController().signal),
		);
		expect(frame.enqueue).toHaveBeenCalledTimes(sent);
		expect(result.current.draft.unsentVoice?.spoken).toEqual(waiting);
		act(() => result.current.retryVoice());
		await waitFor(() => expect(result.current.draft.unsentVoice).toBeUndefined());
		expect(frame.enqueue).toHaveBeenCalledTimes(sent + 1);
		expect(frame.enqueue.mock.calls.at(-1)?.[0]).toMatchObject({
			type: "text",
			body: waiting.text,
			clientNonce: waiting.nonce,
		});
		await act(async () =>
			result.current.submitVoice({ text: "voice now", nonce: "after" }, new AbortController().signal),
		);
		expect(frame.enqueue.mock.calls.at(-1)?.[0]).toMatchObject({ body: "voice now", clientNonce: "after" });
	},
);

test("quoting an explicit task uses one destination, preserves a refused draft and allows detaching", async () => {
	frame.enqueue.mockReset();
	frame.sendToItem.mockReset().mockRejectedValueOnce(new Error("offline"));
	const onTopicSent = vi.fn();
	type Context = Parameters<typeof useFrameChat>[0];
	const { result } = renderHook(() =>
		useFrameChat({
			personId: "alice",
			task: null,
			localContext: null,
			meeting: {} as Context["meeting"],
			onCreated: vi.fn(),
			onTopicSent,
			conversation: {
				id: "one",
				kind: "direct",
				isPrimary: true,
				members: [
					{ memberId: "alice", kind: "person" },
					{ memberId: "bot", kind: "bot" },
				],
			} as unknown as Context["conversation"],
		}),
	);
	await waitFor(() => expect(result.current.draft.loaded && result.current.directAttachments.ready).toBe(true));
	const quote = { senderName: "Alice", replyTo: { id: "a", senderId: "alice", snippet: "original" } };
	act(() => {
		result.current.draft.setText("correction");
		result.current.draft.setQuote({ ...quote, topic: { id: "item", title: "Task" } });
	});
	await act(() => result.current.submit());
	expect(result.current.draft.text).toBe("correction");
	expect(result.current.draft.error).toBe("chat.sendPreserved");
	expect(frame.enqueue).not.toHaveBeenCalled();
	expect(onTopicSent).not.toHaveBeenCalled();
	await act(() => result.current.submit());
	expect(frame.sendToItem).toHaveBeenCalledTimes(2);
	expect(frame.sendToItem.mock.calls[1]?.[1].clientNonce).toBe(frame.sendToItem.mock.calls[0]?.[1].clientNonce);
	expect(frame.enqueue).not.toHaveBeenCalled();
	expect(onTopicSent).toHaveBeenCalledExactlyOnceWith("item");
	act(() => {
		result.current.draft.setText("main");
		result.current.draft.setQuote(quote);
	});
	await act(() => result.current.submit());
	expect(frame.enqueue).toHaveBeenCalledTimes(1);
	expect(frame.sendToItem).toHaveBeenCalledTimes(2);
});

test("focused follow-up quotes only the main thread and restores its untouched draft on exit", async () => {
	type Context = Parameters<typeof useFrameChat>[0];
	frame.items = [];
	frame.enqueue.mockReset().mockResolvedValue(undefined);
	frame.sendToItem.mockReset();
	const { result, rerender } = renderHook(
		(source: string) =>
			useFrameChat({
				personId: "alice",
				task: null,
				localContext: null,
				meeting: {} as Context["meeting"],
				onCreated: vi.fn(),
				conversation: {
					id: "one",
					kind: "direct",
					isPrimary: true,
					members: [
						{ memberId: "alice", kind: "person" },
						{ memberId: "bot", kind: "bot" },
					],
				} as unknown as Context["conversation"],
				focus: source
					? ({
							id: "item",
							failed: false,
							retry: vi.fn(),
							item: {
								id: "item",
								botMemberId: "bot",
								relatedMessages: [
									{ id: "m1", conversationId: source, type: "text", body: "hello", senderId: "bot", attachments: [] },
								],
							},
						} as unknown as Context["focus"])
					: undefined,
			}),
		{ initialProps: "" },
	);
	await waitFor(() => expect(result.current.draft.loaded).toBe(true));
	act(() => result.current.draft.setText("unsent"));
	rerender("private");
	await waitFor(() => expect(result.current.draft.loaded).toBe(true));
	expect(result.current.draft.text).toBe("");
	expect(result.current.blocked).toBe(true);
	rerender("one");
	expect(result.current.blocked).toBe(false);
	act(() => result.current.draft.setText("follow up"));
	await act(() => result.current.submit());
	expect(frame.enqueue.mock.calls[0]?.[0]).toMatchObject({ body: "follow up", replyToId: "m1" });
	expect(frame.sendToItem).not.toHaveBeenCalled();
	rerender("");
	await waitFor(() => expect(result.current.draft.text).toBe("unsent"));
});
