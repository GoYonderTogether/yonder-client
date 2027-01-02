import { QueryClient } from "@tanstack/react-query";
import { ApiClient, ApiError, createEndpoints, type Endpoints, NetworkError } from "@yonder/api-client";
import { beforeEach, expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { updateMessage } from "../realtime/message-cache.ts";
import { attachmentSourceKey, outboxCacheKey } from "../storage/chat-cache.ts";
import { chatOutbox, type OutboxRecord, outgoingMessage, type SendInput } from "./chat-outbox.ts";

const records = vi.hoisted(() => new Map<string, unknown>());
const refuseWrite = vi.hoisted(() => vi.fn<() => boolean>());
const persist = vi.hoisted(() => vi.fn());
const deleting = vi.hoisted(() => vi.fn());
const cacheMedia = vi.hoisted(() => vi.fn());
vi.mock("../storage/media-cache.ts", () => ({ loadMedia: cacheMedia }));
vi.mock("../storage/chat-cache.ts", async (original) => ({
	...(await original<typeof import("../storage/chat-cache.ts")>()),
	listChatCache: async (prefix: string) =>
		[...records.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
	readChatCache: async (key: string) => records.get(key),
	chatCacheKeys: async (prefix: string) => [...records.keys()].filter((key) => key.startsWith(prefix)),
	writeChatCache: async (key: string, record: unknown) => {
		if (refuseWrite()) throw new DOMException("storage full", "QuotaExceededError");
		records.set(key, record);
	},
	updateChatCache: async (key: string, apply: (value: unknown) => unknown) => {
		const value = apply(records.get(key));
		if (value === undefined) {
			deleting(key);
			records.delete(key);
		} else {
			const delay = persist(value);
			if (delay) await delay;
			records.set(key, value);
		}
		return value;
	},
	removeChatCache: async (key: string) => records.delete(key),
}));

const alice = { member: { id: "alice" } };
const first: SendInput = { type: "text", body: "A private draft", clientNonce: "first" };
function query() {
	const client = new QueryClient();
	client.setQueryData(keys.me(), alice);
	return client;
}

beforeEach(() => {
	records.clear();
	refuseWrite.mockReset().mockReturnValue(false);
	deleting.mockReset();
	persist.mockReset();
	cacheMedia.mockReset().mockResolvedValue(undefined);
});

test("a 401 never replays the queued write using another account's refreshed cookie", async () => {
	let accessToken: string | null = "alice-token";
	const writes: RequestInit[] = [];
	const authenticated: string[] = [];
	const client = new ApiClient({
		baseUrl: "https://chat.test",
		appVersion: "test",
		clientKind: "web",
		tokens: {
			getAccessToken: () => accessToken,
			setAccessToken: (token) => {
				accessToken = token;
			},
		},
		async fetch(url, init) {
			if (url.endsWith("/auth/refresh")) return Response.json({ accessToken: "bob-token" });
			if (url.endsWith("/me")) {
				const member = new Headers(init.headers).get("authorization") === "Bearer alice-token" ? "alice" : "bob";
				authenticated.push(member);
				return Response.json({ member: { id: member } });
			}
			writes.push(init);
			return Response.json({ error: { code: "unauthenticated" } }, { status: 401 });
		},
	});
	const outbox = chatOutbox(query(), createEndpoints(client));
	const stop = outbox.start(
		() => client.accessToken,
		() => client.refreshSession({ throwOnUnavailable: true }),
	);
	try {
		await outbox.enqueue("shared-group", "alice", first);
		await vi.waitFor(() => expect(client.accessToken).toBe("bob-token"));
		outbox.resume();
		await vi.waitFor(() => expect(authenticated).toEqual(["alice", "bob"]));
		expect(writes).toHaveLength(1);
		expect(new Headers(writes[0]?.headers).get("authorization")).toBe("Bearer alice-token");
		expect(records.get(outboxCacheKey("alice", "shared-group", first.clientNonce))).toMatchObject({
			message: { pending: true, senderId: "alice" },
		});
	} finally {
		stop();
	}
});

test("a restarted outbox resumes the original file message and does not re-upload confirmed bytes", async () => {
	const sendMessage = vi.fn();
	sendMessage.mockRejectedValueOnce(
		new ApiError({ status: 503, code: "upstream_unavailable", message: "Temporarily unavailable" }),
	);
	sendMessage.mockImplementation(async (id, request) => ({
		message: { ...outgoingMessage(id, "alice", request), id: "server-message", version: 1, pending: false },
		clientNonce: request.clientNonce,
	}));
	const uploadAttachment = vi.fn().mockResolvedValue({ id: "uploaded" });
	const api = {
		me: async () => alice,
		messages: async () => ({ items: [] }),
		sendMessage,
		uploadAttachment,
	} as unknown as Endpoints;
	const firstOutbox = chatOutbox(query(), api);
	const sent = vi.fn();
	const stop = firstOutbox.start(
		() => "alice-token",
		async () => true,
		undefined,
		false,
		sent,
	);
	const onDelivered = vi.fn();
	const key = outboxCacheKey("alice", "shared-group", first.clientNonce);
	try {
		await firstOutbox.enqueue(
			"shared-group",
			"alice",
			{
				...first,
				files: [
					{ nonce: "file-1", name: "reply.txt", kind: "file", mimeType: "text/plain", blob: new Blob(["bytes"]) },
				],
			},
			onDelivered,
		);
		await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
	} finally {
		stop();
	}
	expect((records.get(key) as OutboxRecord).files[0]?.uploaded?.id).toBe("uploaded");

	expect(sent).not.toHaveBeenCalled();
	const restarted = chatOutbox(query(), api);
	const stopRestarted = restarted.start(
		() => "alice-token",
		async () => true,
		undefined,
		false,
		sent,
	);
	try {
		await vi.waitFor(() => expect(records.has(key)).toBe(false));
		expect(onDelivered).not.toHaveBeenCalled();
		expect(sent.mock.calls).toEqual([["alice", "shared-group"]]);
		expect(uploadAttachment).toHaveBeenCalledOnce();
		expect(sendMessage.mock.calls).toEqual([
			["shared-group", { ...first, attachmentIds: ["uploaded"] }, { retried: true }],
			["shared-group", { ...first, attachmentIds: ["uploaded"] }, { retried: true }],
		]);
	} finally {
		stopRestarted();
	}
});

test.each(["send", "retry"])("the %s callback waits for server confirmation and cannot fail the send", async (mode) => {
	const sent = {
		message: { ...outgoingMessage("one", "alice", first), id: "posted", pending: false },
		clientNonce: first.clientNonce,
	};
	let confirm: (value: typeof sent) => void = () => {};
	const sendMessage = vi.fn(() => new Promise<typeof sent>((resolve) => (confirm = resolve)));
	if (mode === "retry")
		sendMessage.mockRejectedValueOnce(
			new ApiError({ status: 400, code: "invalid_request", message: "Invalid message" }),
		);
	const onDelivered = vi.fn(async () => {
		throw new Error("notification_unavailable");
	});
	const outbox = chatOutbox(query(), { me: async () => alice, sendMessage } as unknown as Endpoints);
	const stop = outbox.start(
		() => "alice-token",
		async () => true,
	);
	try {
		const key = outboxCacheKey("alice", "one", first.clientNonce);
		await outbox.enqueue("one", "alice", first, onDelivered);
		if (mode === "retry") {
			await vi.waitFor(() => expect(records.get(key)).toMatchObject({ message: { sendFailed: true } }));
			expect(onDelivered).not.toHaveBeenCalled();
			await expect(outbox.retry("one", "alice", first.clientNonce, onDelivered)).resolves.toBe(true);
		}
		const attempts = mode === "retry" ? 2 : 1;
		await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(attempts));
		expect(onDelivered).not.toHaveBeenCalled();
		confirm(sent);
		await vi.waitFor(() => expect(onDelivered).toHaveBeenCalledOnce());
		expect(records.has(key)).toBe(false);
		expect(sendMessage).toHaveBeenCalledTimes(attempts);
	} finally {
		stop();
	}
});

test("a stalled final upload retries the same image batch and sends it even when preview caching stalls", async () => {
	vi.useFakeTimers();
	cacheMedia.mockImplementation(() => new Promise(() => {}));
	const body = { ...first, body: "", clientNonce: "photos" };
	const uploads: { nonce: string; signal: AbortSignal | null | undefined }[] = [];
	const messages: SendInput[] = [];
	const client = new ApiClient({
		baseUrl: "https://chat.test",
		appVersion: "test",
		clientKind: "shell",
		tokens: { getAccessToken: () => "alice-token", setAccessToken: () => {} },
		async fetch(url, init) {
			if (url.endsWith("/me")) return Response.json(alice);
			if (url.endsWith("/attachments")) {
				const nonce = new Headers(init.headers).get("idempotency-key") ?? "";
				uploads.push({ nonce, signal: init.signal });
				if (uploads.length === 5) return new Promise(() => {});
				return Response.json({ id: `attachment-${nonce}` });
			}
			const message = JSON.parse(String(init.body)) as SendInput;
			messages.push(message);
			return Response.json({
				message: {
					...outgoingMessage("one", "alice", message),
					id: "posted",
					attachments: message.attachmentIds?.map((id) => ({ id })),
				},
				clientNonce: message.clientNonce,
			});
		},
	});
	const outbox = chatOutbox(query(), createEndpoints(client));
	const stop = outbox.start(
		() => client.accessToken,
		async () => true,
	);
	try {
		await outbox.enqueue("one", "alice", {
			...body,
			files: Array.from({ length: 5 }, (_, index) => ({
				nonce: `photo-${index}`,
				name: `${index}.heic`,
				kind: "image",
				mimeType: "image/heic",
				blob: new Blob(["image bytes"]),
			})),
		});
		await vi.waitFor(() => expect(uploads).toHaveLength(5));
		expect(messages).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(63_000);
		await vi.waitFor(() => expect(messages).toHaveLength(1));
		expect(uploads.slice(4).map(({ nonce }) => nonce)).toEqual(["photo-4", "photo-4"]);
		expect(uploads[4]?.signal?.aborted).toBe(true);
		expect(messages).toEqual([
			{ ...body, attachmentIds: Array.from({ length: 5 }, (_, index) => `attachment-photo-${index}`) },
		]);
		await vi.waitFor(() => expect(cacheMedia).toHaveBeenCalledTimes(5));
		expect(records.has(outboxCacheKey("alice", "one", body.clientNonce))).toBe(false);
	} finally {
		stop();
		vi.useRealTimers();
	}
});

test("a saved upload receipt rejected by the server is refreshed with the same bytes and nonces", async () => {
	const sendMessage = vi
		.fn()
		.mockRejectedValueOnce(new ApiError({ status: 400, code: "upload_invalid", message: "Upload expired" }))
		.mockImplementation(async (id, request) => ({
			message: { ...outgoingMessage(id, "alice", request), id: "posted" },
			clientNonce: request.clientNonce,
		}));
	const uploadAttachment = vi.fn().mockResolvedValue({ id: "fresh" });
	const request = { ...first, body: "" };
	const key = outboxCacheKey("alice", "one", request.clientNonce);
	const file = {
		nonce: "photo",
		name: "photo.heic",
		kind: "image",
		mimeType: "image/heic",
		blob: new Blob(["bytes"]),
	} as const;
	const outbox = chatOutbox(query(), {
		me: async () => alice,
		messages: async () => ({ items: [] }),
		sendMessage,
		uploadAttachment,
	} as unknown as Endpoints);
	records.set(key, {
		request,
		message: outgoingMessage("one", "alice", request),
		files: [{ ...file, uploaded: { id: "expired" } }],
	});
	const stop = outbox.start(
		() => "alice-token",
		async () => true,
	);
	try {
		await vi.waitFor(() => expect(records.has(key)).toBe(false));
		expect(uploadAttachment).toHaveBeenCalledExactlyOnceWith(expect.any(File), file.nonce, undefined, {
			retried: true,
		});
		expect(sendMessage.mock.calls).toEqual([
			["one", { ...request, attachmentIds: ["expired"] }, { retried: true }],
			["one", { ...request, attachmentIds: ["fresh"] }, { retried: true }],
		]);
	} finally {
		stop();
	}
});

function confirmation(owner: string, request: SendInput = first) {
	return { ...outgoingMessage("one", owner, request), pending: false, version: 1, id: "posted" };
}

const uploaded = { id: "attachment", kind: "file", name: "a", mimeType: "text/plain", size: 5 } as const;

test("a realtime receipt before lost HTTP settles the attachment and callback once", async () => {
	const client = query();
	const sendMessage = vi.fn(async () => {
		updateMessage(client, { ...confirmation("alice"), attachments: [uploaded] });
		throw new NetworkError(new Error("lost"));
	});
	const onDelivered = vi.fn();
	const outbox = chatOutbox(client, { me: async () => alice, sendMessage } as unknown as Endpoints);
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	try {
		const blob = new Blob(["bytes"]);
		await outbox.enqueue(
			"one",
			"alice",
			{
				...first,
				files: [
					{
						nonce: "file",
						sourceToken: "picker-token",
						name: "a",
						mimeType: "text/plain",
						kind: "file",
						blob,
						uploaded: { id: "attachment", kind: "file", name: "a", mimeType: "text/plain", size: blob.size },
					},
				],
			},
			onDelivered,
		);
		await vi.waitFor(() => expect(onDelivered).toHaveBeenCalledOnce());
		expect(cacheMedia).toHaveBeenCalledWith(
			"alice",
			{ attachmentId: "attachment" },
			"original",
			expect.objectContaining({ localBlob: blob }),
		);
		expect(records.get(attachmentSourceKey("alice", "attachment"))).toBe("picker-token");
		expect(JSON.stringify(sendMessage.mock.calls)).not.toContain("picker-token");
		expect(records.size).toBe(1);
		outbox.resume();
		expect(sendMessage).toHaveBeenCalledOnce();
	} finally {
		stop();
	}
});

test("restart skips legacy answers and confirmed messages on older pages but delivers a different sender's nonce", async () => {
	const client = query();
	const sendMessage = vi.fn(async () => ({ message: confirmation("alice"), clientNonce: first.clientNonce }));
	const outbox = chatOutbox(client, { me: async () => alice, sendMessage } as unknown as Endpoints);
	const confirmed = { ...first, clientNonce: "settled" };
	const old = { ...first, clientNonce: "option:old" };
	for (const request of [confirmed, old, first]) {
		records.set(outboxCacheKey("alice", "one", request.clientNonce), {
			request,
			message: outgoingMessage("one", "alice", request),
			files: [],
		});
	}
	client.setQueryData(keys.messages.latest("one"), {
		pages: [
			{ items: [{ ...confirmation("bob"), id: "other" }] },
			{ items: [{ ...confirmation("alice", confirmed), id: "prior" }] },
		],
		pageParams: [undefined, "prior"],
	});
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	try {
		await vi.waitFor(() => expect(records.size).toBe(1));
		expect(sendMessage).toHaveBeenCalledExactlyOnceWith("one", first, { retried: true });
		await expect(outbox.retry("one", "alice", old.clientNonce)).resolves.toBe(false);
		await expect(outbox.enqueue("one", "alice", old)).rejects.toThrow("immediate_answer_required");
	} finally {
		stop();
	}
});

test("a blocked local delete retries cleanup only, even if history is evicted", async () => {
	const client = query();
	const sendMessage = vi.fn(async () => ({ message: confirmation("alice"), clientNonce: first.clientNonce }));
	const onDelivered = vi.fn();
	const outbox = chatOutbox(client, { me: async () => alice, sendMessage } as unknown as Endpoints);
	deleting.mockImplementation(() => {
		throw new Error("blocked");
	});
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	try {
		await outbox.enqueue("one", "alice", first, onDelivered);
		await vi.waitFor(() => expect(onDelivered).toHaveBeenCalledOnce());
		expect(deleting.mock.calls.length).toBeLessThanOrEqual(2);
		client.removeQueries({ queryKey: keys.messages.latest("one") });
		deleting.mockReset();
		outbox.resume();
		await vi.waitFor(() => expect(records.size).toBe(0));
		expect(sendMessage).toHaveBeenCalledOnce();
		expect(onDelivered).toHaveBeenCalledOnce();
	} finally {
		stop();
	}
});

const localFile = {
	nonce: "upload",
	kind: "file",
	name: "a",
	mimeType: "text/plain",
	blob: new Blob(["first"]),
	uploaded,
} as const;

test("publish only after registering matching local bytes, without waiting for cache writes", async () => {
	const client = query();
	const second = { ...localFile, blob: new Blob(["other"]), nonce: "second", uploaded: { ...uploaded, id: "second" } };
	const third = { ...localFile, nonce: "third", uploaded: { ...uploaded, id: "stale" } };
	const attachments = [second.uploaded, { ...uploaded, id: "from-another-device" }, uploaded];
	const sendMessage = vi.fn(async () => ({
		message: { ...confirmation("alice"), attachments },
		clientNonce: first.clientNonce,
	}));
	const outbox = chatOutbox(client, { me: async () => alice, sendMessage } as unknown as Endpoints);
	cacheMedia
		.mockImplementationOnce(() => {
			throw new Error("cache_unavailable");
		})
		.mockImplementationOnce(() => new Promise(() => {}));
	const events: unknown[] = [];
	const unsubscribe = client.getQueryCache().subscribe((event) => {
		if (
			event.type === "updated" &&
			event.query.queryKey[0] === keys.messages.latest("one")[0] &&
			event.query.state.data?.pages[0]?.items.some((item: { id: string }) => item.id === "posted")
		) {
			events.push(cacheMedia.mock.calls.map(([, resource, , download]) => [resource.attachmentId, download.localBlob]));
		}
	});
	const onDelivered = vi.fn();
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	try {
		await outbox.enqueue("one", "alice", { ...first, files: [localFile, second, third] }, onDelivered);
		await vi.waitFor(() => expect(onDelivered).toHaveBeenCalledOnce());
		expect(events[0]).toEqual([
			["second", second.blob],
			["attachment", localFile.blob],
		]);
		expect(cacheMedia.mock.calls[0]?.[3].localBlob).toBe(second.blob);
		expect(cacheMedia.mock.calls[1]?.[3].localBlob).toBe(localFile.blob);
		expect(records.size).toBe(0);
		expect(sendMessage).toHaveBeenCalledOnce();
	} finally {
		unsubscribe();
		stop();
	}
});

test("a failed attachment blocks only its conversation until a successful manual retry, including after restart", async () => {
	const requests: string[] = [];
	const sendMessage = vi.fn(async (id: string, request: SendInput) => {
		requests.push(request.clientNonce);
		if (request.clientNonce === "text-failure")
			throw new ApiError({ status: 400, code: "invalid_request", message: "failed" });
		return {
			message: {
				...confirmation("alice", request),
				id: `posted-${request.clientNonce}`,
				conversationId: id,
				attachments: request.attachmentIds?.length ? [uploaded] : [],
			},
			clientNonce: request.clientNonce,
		};
	});
	const uploadAttachment = vi
		.fn()
		.mockRejectedValueOnce(
			new ApiError({ status: 413, code: "upload_invalid", message: "failed", details: { reason: "storage_limit" } }),
		)
		.mockResolvedValue(uploaded);
	const api = {
		me: async () => alice,
		messages: async () => ({ items: [] }),
		sendMessage,
		uploadAttachment,
	} as unknown as Endpoints;
	const outbox = chatOutbox(query(), api);
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	const key = outboxCacheKey("alice", "one", first.clientNonce);
	try {
		const { uploaded: _uploaded, ...file } = localFile;
		await outbox.enqueue("one", "alice", { ...first, files: [file] });
		await vi.waitFor(() =>
			expect(records.get(key)).toMatchObject({ message: { sendFailed: true, storageBlocked: true } }),
		);
		await outbox.enqueue("one", "alice", { ...first, clientNonce: "next" });
		await outbox.enqueue("one", "alice", { ...first, clientNonce: "last" });
		await outbox.enqueue("two", "alice", { ...first, clientNonce: "text-failure" });
		await outbox.enqueue("two", "alice", { ...first, clientNonce: "unblocked" });
		await vi.waitFor(() => expect(requests).toEqual(["text-failure", "unblocked"]));
		expect(records.get(outboxCacheKey("alice", "one", "next"))).toMatchObject({ message: { pending: true } });
	} finally {
		stop();
	}
	const restarted = chatOutbox(query(), api);
	const stopAgain = restarted.start(
		() => "token",
		async () => true,
	);
	try {
		await restarted.enqueue("two", "alice", { ...first, clientNonce: "after-restart" });
		await vi.waitFor(() => expect(requests).toEqual(["text-failure", "unblocked", "after-restart"]));
		expect(uploadAttachment).toHaveBeenCalledOnce();
		expect(await restarted.retry("one", "alice", first.clientNonce)).toBe(true);
		await vi.waitFor(() => expect(requests.slice(3)).toEqual(["first", "next", "last"]));
		expect(uploadAttachment).toHaveBeenCalledTimes(2);
		expect(records.size).toBe(1);
	} finally {
		stopAgain();
	}
});

test("a late matching receipt clears a failed attachment barrier even when its local deletion fails", async () => {
	const client = query();
	const key = outboxCacheKey("alice", "one", first.clientNonce);
	records.set(key, {
		request: first,
		message: {
			...outgoingMessage("one", "alice", first),
			pending: false,
			sendFailed: true,
			createdAt: "2025-01-01T00:00:00Z",
		},
		files: [localFile],
	} satisfies OutboxRecord);
	deleting.mockImplementation((target: string) => {
		if (target === key) throw new Error("blocked");
	});
	const sendMessage = vi.fn(async (id: string, request: SendInput) => ({
		message: { ...confirmation("alice", request), conversationId: id, id: request.clientNonce },
		clientNonce: request.clientNonce,
	}));
	client.setQueryData(keys.messages.latest("one"), {
		pages: [{ items: [confirmation("bob")] }],
		pageParams: [undefined],
	});
	const outbox = chatOutbox(client, { me: async () => alice, sendMessage } as unknown as Endpoints);
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	try {
		await outbox.enqueue("one", "alice", { ...first, clientNonce: "waiting" });
		await outbox.enqueue("two", "alice", { ...first, clientNonce: "other" });
		await vi.waitFor(() => expect(sendMessage.mock.calls.map(([, req]) => req.clientNonce)).toEqual(["other"]));
		client.setQueryData(keys.messages.latest("one"), {
			pages: [{ items: [{ ...confirmation("alice"), attachments: [uploaded] }] }],
			pageParams: [undefined],
		});
		outbox.resume();
		await vi.waitFor(() =>
			expect(sendMessage.mock.calls.map(([, req]) => req.clientNonce)).toEqual(["other", "waiting"]),
		);
		expect(cacheMedia).toHaveBeenCalledOnce();
		expect(records.has(key)).toBe(true);
		client.removeQueries({ queryKey: keys.messages.latest("one") });
		deleting.mockReset();
		outbox.resume();
		await vi.waitFor(() => expect(records.size).toBe(0));
		expect(sendMessage).toHaveBeenCalledTimes(2);
	} finally {
		stop();
	}
});

test("a delayed HTTP response never registers a preview after a recall", async () => {
	const client = query();
	const message = { ...confirmation("alice"), attachments: [uploaded] };
	const sendMessage = vi.fn(async () => {
		updateMessage(client, {
			...message,
			version: 2,
			attachments: [],
			recalled: { at: "2025-01-01T00:00:00Z", by: "sender" },
		});
		return { message, clientNonce: first.clientNonce };
	});
	const outbox = chatOutbox(client, { me: async () => alice, sendMessage } as unknown as Endpoints);
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	try {
		await outbox.enqueue("one", "alice", { ...first, files: [localFile] });
		await vi.waitFor(() => expect(records.size).toBe(0));
		expect(cacheMedia).not.toHaveBeenCalled();
		expect(sendMessage).toHaveBeenCalledOnce();
	} finally {
		stop();
	}
});

test("a persistent second upload rejection offers a scoped choice after restart, without sending later text", async () => {
	const { uploaded: _uploaded, ...file } = localFile;
	const uploadAttachment = vi
		.fn()
		.mockResolvedValueOnce(uploaded)
		.mockRejectedValue(new ApiError({ status: 413, code: "invalid_request", message: "rejected" }));
	const sendMessage = vi.fn();
	const api = { me: async () => alice, uploadAttachment, sendMessage } as unknown as Endpoints;
	const outbox = chatOutbox(query(), api);
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	try {
		await outbox.enqueue("one", "alice", { ...first, files: [file, { ...file, nonce: "second" }] });
		await vi.waitFor(() =>
			expect(records.get(outboxCacheKey("alice", "one", "first"))).toMatchObject({ message: { sendFailed: true } }),
		);
		await outbox.enqueue("one", "alice", { ...first, clientNonce: "next" });
	} finally {
		stop();
	}
	const client = query();
	const restarted = chatOutbox(client, api);
	const end = restarted.start(
		() => "token",
		async () => true,
	);
	try {
		const choice = await restarted.review("one", "alice", "first");
		expect(choice?.following).toHaveLength(1);
		expect(choice?.canDiscardAll).toBe(true);
		expect(await restarted.review("other", "alice", "first")).toBeUndefined();
		expect(await restarted.review("one", "bob", "first")).toBeUndefined();
		expect(sendMessage).not.toHaveBeenCalled();
		expect(uploadAttachment).toHaveBeenCalledTimes(2);
	} finally {
		end();
	}
});

test("unknown POST after restart checks the original person's receipt before retrying, including an older record", async () => {
	const client = query();
	const key = outboxCacheKey("alice", "one", "first");
	const own = { ...confirmation("alice"), attachments: [uploaded] };
	const messages = vi.fn(async () => ({
		items: [
			{ ...own, senderKind: "bot", id: "bot" },
			{ ...own, senderId: "other", id: "other" },
			{ ...own, conversationId: "two", id: "elsewhere" },
			own,
		],
	}));
	const sendMessage = vi.fn();
	const api = { me: async () => alice, sendMessage, messages } as unknown as Endpoints;
	records.set(key, {
		request: first,
		files: [localFile],
		message: { ...outgoingMessage("one", "alice", first), pending: false, sendFailed: true, attachments: [uploaded] },
	});
	client.setQueryData(keys.messages.latest("one"), {
		pages: [{ items: [(records.get(key) as OutboxRecord).message] }],
	});
	const outbox = chatOutbox(client, api);
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	try {
		const choice = vi.fn();
		await outbox.retry("one", "alice", "first", undefined, choice);
		await vi.waitFor(() => expect(records.has(key)).toBe(false));
		expect(messages).toHaveBeenCalledWith("one", undefined, { markRead: false, signal: expect.any(AbortSignal) });
		expect(choice).not.toHaveBeenCalled();
		expect(sendMessage).not.toHaveBeenCalled();
		expect(client.getQueryData(keys.messages.latest("one"))).toMatchObject({ pages: [{ items: [{ id: "posted" }] }] });
	} finally {
		stop();
	}
});

test("neither a changed owner nor a matching late receipt can apply an open discard choice", async () => {
	const client = query();
	const outbox = chatOutbox(client, {} as Endpoints);
	const key = outboxCacheKey("alice", "one", "first");
	const { uploaded: _saved, ...file } = localFile;
	records.set(key, {
		message: { ...outgoingMessage("one", "alice", first), pending: false, sendFailed: true },
		files: [file],
		request: first,
	});
	const choice = await outbox.review("one", "alice", "first");
	if (!choice) throw new Error("legacy upload should remain recoverable");
	client.setQueryData(keys.me(), { member: { id: "bob" } });
	expect(await outbox.resolve(choice, "continue")).toBe(false);
	client.setQueryData(keys.me(), alice);
	client.setQueryData(keys.messages.latest("one"), {
		pages: [{ items: [{ ...confirmation("alice"), senderKind: "bot" }] }],
	});
	expect(await outbox.review("one", "alice", "first")).toBeDefined();
	client.setQueryData(keys.messages.latest("one"), { pages: [{ items: [confirmation("alice")] }] });
	expect(await outbox.resolve(choice, "discard")).toBe(false);
	expect(await outbox.review("one", "alice", "first")).toBeUndefined();
	expect(records.has(key)).toBe(true);
});

test("a prior unknown attachment submission stays non-discardable if later recovery fails", async () => {
	const client = query();
	const key = outboxCacheKey("alice", "one", "first");
	const api = {
		me: async () => alice,
		messages: async () => ({ items: [] }),
		sendMessage: vi
			.fn()
			.mockRejectedValue(new ApiError({ status: 408, code: "invalid_request", message: "timed out" })),
	} as unknown as Endpoints;
	const outbox = chatOutbox(client, api);
	const stop = outbox.start(
		() => "token",
		async () => true,
	);
	try {
		await outbox.enqueue("one", "alice", { ...first, files: [localFile] });
		await vi.waitFor(() =>
			expect(records.get(key)).toMatchObject({ stage: "submitted", message: { sendFailed: true } }),
		);
		expect(await outbox.review("one", "alice", "first")).toBeUndefined();
	} finally {
		stop();
	}
});

test.each(["fresh", "realtime-first", "reply", "inactive", "lost", "other-body", "ordinary", "expired"])(
	"location capability and receipt are confined to one foreground send: %s",
	async (mode) => {
		const writes: RequestInit[] = [];
		const cache = query();
		let active = mode !== "inactive";
		const input = mode === "reply" ? { ...first, replyToId: "quote" } : first;
		const client = new ApiClient({
			baseUrl: "https://chat.test",
			appVersion: "test",
			clientKind: "shell",
			tokens: { getAccessToken: () => "A", setAccessToken: () => {} },
			async fetch(url, init) {
				if (url.endsWith("/me")) return Response.json(alice);
				writes.push(init);
				if (mode === "lost" && writes.length === 1) throw new Error("network");
				if (mode === "expired") active = false;
				const message = confirmation("alice", input);
				if (mode === "other-body") message.body = "different";
				if (mode === "realtime-first") {
					updateMessage(cache, message);
					records.delete(outboxCacheKey("alice", "one", first.clientNonce));
					await Promise.resolve();
				}
				return Response.json({ message, clientNonce: input.clientNonce, requestCurrentLocation: mode !== "ordinary" });
			},
		});
		const outbox = chatOutbox(cache, createEndpoints(client));
		const stop = outbox.start(
			() => "A",
			async () => false,
		);
		const request = vi.fn(async () => {});
		const notifications = vi.fn();
		try {
			await outbox.enqueue("one", "alice", input, notifications, { active: () => active, request });
			if (mode === "lost") {
				await vi.waitFor(() => expect(writes).toHaveLength(1));
				expect(JSON.stringify([...records.values()])).not.toContain("foregroundLocation");
				outbox.resume();
			}
			await vi.waitFor(() => expect(records.size).toBe(0));
			expect(writes.map((write) => new Headers(write.headers).get("x-yonder-location"))).toEqual(
				mode === "lost" ? ["1", null] : [mode === "reply" || mode === "inactive" ? null : "1"],
			);
			const eligible = mode === "fresh" || mode === "realtime-first";
			expect(request).toHaveBeenCalledTimes(eligible ? 1 : 0);
			if (eligible) expect(request).toHaveBeenCalledWith(expect.any(Function), "posted");
			expect(notifications).toHaveBeenCalledTimes(eligible ? 0 : 1);
		} finally {
			stop();
		}
	},
);

test("a write refusal never lets a draft skip a queued send or cross accounts, and attachments stay local", async () => {
	refuseWrite.mockReturnValue(true);
	const sendMessage = vi.fn();
	const me = vi.fn().mockResolvedValue(alice);
	const outbox = chatOutbox(query(), { sendMessage, me } as unknown as Endpoints);
	let token = "one";
	const stop = outbox.start(
		() => token,
		async () => false,
	);
	try {
		await expect(outbox.enqueue("chat", "alice", { ...first, attachmentIds: ["image"] })).rejects.toThrow(
			"storage full",
		);
		const older = outboxCacheKey("alice", "chat", "earlier");
		records.set(older, outgoingMessage("chat", "alice", { ...first, clientNonce: "earlier" }));
		await expect(outbox.enqueue("chat", "alice", first)).rejects.toThrow("outbox_pending");
		records.delete(older);
		token = "two";
		me.mockResolvedValue({ member: { id: "bob" } });
		await expect(outbox.enqueue("chat", "alice", first)).rejects.toThrow("session_changed");
		expect(sendMessage).not.toHaveBeenCalled();
	} finally {
		stop();
	}
});

test("a missing HTTP receipt during a cache outage keeps the same quoted request for manual retry", async () => {
	refuseWrite.mockReturnValue(true);
	const input = { ...first, replyToId: "question" };
	const sendMessage = vi
		.fn()
		.mockRejectedValueOnce(new Error("network"))
		.mockResolvedValue({
			message: { ...outgoingMessage("chat", "alice", input), id: "confirmed", pending: false, version: 1 },
			clientNonce: input.clientNonce,
		});
	const outbox = chatOutbox(query(), { sendMessage, me: async () => alice } as unknown as Endpoints);
	const stop = outbox.start(
		() => "one",
		async () => false,
	);
	const sent = vi.fn();
	try {
		await expect(outbox.enqueue("chat", "alice", input, sent)).rejects.toThrow("network");
		expect(sent).not.toHaveBeenCalled();
		await outbox.enqueue("chat", "alice", input, sent);
		expect(sent).toHaveBeenCalledOnce();
		expect(sendMessage.mock.calls.map((c) => c[1])).toEqual([input, input]);
		expect(records.size).toBe(0);
	} finally {
		stop();
	}
});

function mobileFiles(...sizes: number[]) {
	return sizes.map((size, index) => ({
		nonce: `file-${index}`,
		name: `image-${index}.jpg`,
		kind: "image" as const,
		mimeType: "image/jpeg",
		blob: new Blob([new Uint8Array(size)]),
	}));
}

test.each([true, false])(
	"background=%s limits staging, serializes large files, preserves order and sends once",
	async (background) => {
		const completed = new Map<string, () => void>();
		const uploadAttachment = vi.fn(
			(_file: File, nonce: string) =>
				new Promise((resolve) => {
					completed.set(nonce, () => resolve({ id: nonce }));
				}),
		);
		const sendMessage = vi.fn(async (id, request) => ({
			message: { ...outgoingMessage(id, "alice", request), id: "server-message", pending: false },
			clientNonce: request.clientNonce,
		}));
		const api = { me: async () => alice, uploadAttachment, sendMessage } as unknown as Endpoints;
		const outbox = chatOutbox(query(), api);
		const stop = outbox.start(
			() => "session",
			async () => true,
			undefined,
			background,
		);
		try {
			const files = mobileFiles(100, 200, 300, 400, 4 * 1024 * 1024 + 1, 600, 700);
			await outbox.enqueue("one", "alice", { ...first, files });
			const batches = background ? [[2, 0, 1], [3], [4], [6, 5]] : [[0], [1], [2], [3], [4], [5], [6]];
			let started = 0;
			for (const batch of batches) {
				started += batch.length;
				await vi.waitFor(() => expect(uploadAttachment).toHaveBeenCalledTimes(started));
				expect(sendMessage).not.toHaveBeenCalled();
				for (const index of batch) completed.get(`file-${index}`)?.();
			}
			await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
			expect(sendMessage.mock.calls[0]?.[1].attachmentIds).toEqual(files.map((f) => f.nonce));
		} finally {
			stop();
		}
	},
);

test("a failed background batch cancels siblings and restart reuses only completed receipts", async () => {
	const sendMessage = vi.fn(async (id, request) => ({
		message: { ...outgoingMessage(id, "alice", request), id: "server-message", pending: false },
		clientNonce: request.clientNonce,
	}));
	const key = outboxCacheKey("alice", "one", first.clientNonce);
	let fail = () => {};
	let aborted = false;
	let restart = false;
	const uploadAttachment = vi.fn(async (_file: File, nonce: string, signal?: AbortSignal) => {
		if (restart || nonce === "file-0") return { id: nonce };
		return new Promise((_resolve, reject) => {
			if (nonce === "file-1") fail = () => reject(new NetworkError(undefined));
			else
				signal?.addEventListener("abort", () => {
					aborted = true;
					reject(signal.reason);
				});
		});
	});
	const api = { me: async () => alice, uploadAttachment, sendMessage } as unknown as Endpoints;
	const outbox = chatOutbox(query(), api);
	const stop = outbox.start(
		() => "session",
		async () => true,
		undefined,
		true,
	);
	try {
		await outbox.enqueue("one", "alice", { ...first, files: mobileFiles(12, 13, 14) });
		await vi.waitFor(() => expect((records.get(key) as OutboxRecord)?.files[0]?.uploaded?.id).toBe("file-0"));
		fail();
		await vi.waitFor(() => expect(aborted).toBe(true));
		expect(sendMessage).not.toHaveBeenCalled();
	} finally {
		stop();
	}
	restart = true;
	const stopAgain = chatOutbox(query(), api).start(
		() => "session",
		async () => true,
		undefined,
		true,
	);
	try {
		await vi.waitFor(() => expect(records.has(key)).toBe(false));
		expect(uploadAttachment.mock.calls.map(([, nonce]) => nonce)).toEqual([
			"file-0",
			"file-1",
			"file-2",
			"file-1",
			"file-2",
		]);
		expect(sendMessage).toHaveBeenCalledOnce();
		expect(sendMessage.mock.calls[0]?.[1].attachmentIds).toEqual(["file-0", "file-1", "file-2"]);
	} finally {
		stopAgain();
	}
});

test("an interrupted voice stays local across restarts without blocking later messages until a single explicit retry", async () => {
	const clip: SendInput = {
		type: "voice",
		body: "",
		clientNonce: "hold:interrupted",
		voice: { durationMs: 255254, transcribe: true },
		replyToId: "quoted",
		files: ["a", "b"].map((nonce) => ({
			nonce,
			name: `${nonce}.wav`,
			kind: "audio",
			mimeType: "audio/wav",
			blob: new Blob([nonce]),
		})),
	};
	const uploadAttachment = vi.fn(async (_file: File, nonce: string) => ({ id: `uploaded-${nonce}` }));
	const sendMessage = vi.fn(async (conversation: string, input: SendInput) => ({
		clientNonce: input.clientNonce,
		message: {
			...outgoingMessage(conversation, "alice", input),
			id: `server-${input.clientNonce}`,
			version: 1,
			pending: false,
		},
	}));
	const api = { me: async () => alice, sendMessage, uploadAttachment } as unknown as Endpoints;
	const key = outboxCacheKey("alice", "one", clip.clientNonce);
	const original = chatOutbox(query(), api);
	const stop = original.start(
		() => "token",
		async () => false,
	);
	try {
		await original.enqueue("one", "alice", clip, undefined, undefined, "interrupted");
		const record = records.get(key) as OutboxRecord;
		expect(record.message).toMatchObject({
			conversationId: "one",
			pending: false,
			sendFailed: true,
			queuedLocally: true,
			clientNonce: clip.clientNonce,
			voice: { durationMs: 255254 },
			replyToId: "quoted",
		});
		expect(record.message.attachments.map((a) => a.id)).toEqual([
			"outbox-attachment:one:hold%3Ainterrupted:0",
			"outbox-attachment:one:hold%3Ainterrupted:1",
		]);
		expect(await Promise.all(record.files.map((f) => f.blob.text()))).toEqual(["a", "b"]);
	} finally {
		stop();
	}
	const restarted = chatOutbox(query(), api);
	const finish = restarted.start(
		() => "token",
		async () => false,
	);
	try {
		restarted.resume();
		await restarted.enqueue("one", "alice", first);
		await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
		expect(sendMessage.mock.calls[0]?.[1]).toEqual(first);
		expect(uploadAttachment).not.toHaveBeenCalled();
		expect(await restarted.review("one", "alice", clip.clientNonce)).toBeUndefined();
		expect(await restarted.retry("one", "bob", clip.clientNonce)).toBe(false);
		expect(records.has(key)).toBe(true);
		await Promise.all([
			restarted.retry("one", "alice", clip.clientNonce),
			restarted.retry("one", "alice", clip.clientNonce),
		]);
		await vi.waitFor(() => expect(records.has(key)).toBe(false));
		expect(uploadAttachment.mock.calls.map(([, nonce]) => nonce)).toEqual(["a", "b"]);
		expect(sendMessage).toHaveBeenCalledTimes(2);
		expect(sendMessage.mock.calls[1]).toEqual([
			"one",
			{
				type: "voice",
				body: "",
				clientNonce: clip.clientNonce,
				voice: clip.voice,
				replyToId: "quoted",
				attachmentIds: ["uploaded-a", "uploaded-b"],
			},
			{ retried: true },
		]);
	} finally {
		finish();
	}
});

test.each(["lost-body", "missing-id", "cache-abort", "submission-abort"])(
	"two mobile images recover after %s without losing their order or replaying an acknowledged upload",
	async (fault) => {
		const uploads: string[] = [];
		const posts: SendInput[] = [];
		const client = new ApiClient({
			baseUrl: "https://chat.test",
			appVersion: "test",
			clientKind: "shell",
			tokens: { getAccessToken: () => "A", setAccessToken: () => {} },
			async fetch(url, init) {
				if (url.endsWith("/me")) return Response.json(alice);
				if (url.endsWith("/attachments")) {
					const nonce = String((init.body as FormData).get("clientNonce"));
					uploads.push(nonce);
					if (uploads.length === 2 && fault === "missing-id") return Response.json({});
					if (uploads.length === 2 && fault === "lost-body") return new Response('{"id":');
					return Response.json({ id: nonce });
				}
				const request = JSON.parse(String(init.body));
				posts.push(request);
				return Response.json({ message: confirmation("alice", request), clientNonce: request.clientNonce });
			},
		});
		let failed = false;
		persist.mockImplementation((record: OutboxRecord) => {
			if (failed || !fault.endsWith("-abort")) return;
			if (fault === "cache-abort" ? record.files[1]?.uploaded : record.stage === "submitted") {
				failed = true;
				throw new DOMException("transaction interrupted", "UnknownError");
			}
		});
		const key = outboxCacheKey("alice", "one", first.clientNonce);
		const outbox = chatOutbox(query(), createEndpoints(client));
		const stop = outbox.start(
			() => "A",
			async () => false,
		);
		try {
			await outbox.enqueue("one", "alice", { ...first, files: mobileFiles(100, 110) });
			await vi.waitFor(() => expect(uploads).toEqual(["file-0", "file-1"]));
			expect(posts).toHaveLength(0);
			expect(records.get(key)).toMatchObject({ message: { pending: true } });
			outbox.resume();
			await vi.waitFor(() => expect(records.has(key)).toBe(false));
			expect(uploads).toEqual(fault === "submission-abort" ? ["file-0", "file-1"] : ["file-0", "file-1", "file-1"]);
			expect(posts).toEqual([{ ...first, attachmentIds: ["file-0", "file-1"] }]);
		} finally {
			stop();
		}
	},
);

test("a suspended cache write releases the conversation after a deadline and retries with backoff", async () => {
	vi.useFakeTimers();
	const uploadAttachment = vi.fn(async () => ({ id: "img" }));
	const sendMessage = vi.fn(async () => ({ message: confirmation("alice"), clientNonce: first.clientNonce }));
	const api = { me: async () => alice, uploadAttachment, sendMessage } as unknown as Endpoints;
	const outbox = chatOutbox(query(), api);
	const stop = outbox.start(
		() => "A",
		async () => false,
	);
	persist.mockImplementationOnce(() => new Promise(() => {}));
	try {
		await outbox.enqueue("one", "alice", { ...first, files: mobileFiles(100) });
		await vi.advanceTimersByTimeAsync(31_999);
		expect(uploadAttachment).toHaveBeenCalledOnce();
		expect(sendMessage).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(uploadAttachment).toHaveBeenCalledTimes(2);
		expect(sendMessage).toHaveBeenCalledOnce();
		expect(records.size).toBe(0);
	} finally {
		stop();
		vi.useRealTimers();
	}
});

test.each(["me", "history"])(
	"a suspended %s request retries without bypassing identity or replaying a delivered photo",
	async (fault) => {
		vi.useFakeTimers();
		const me = vi.fn(async (_signal?: AbortSignal) => alice);
		const messages = vi.fn(async (_id: string, _before: unknown, _options: { signal: AbortSignal }) => ({
			items: [{ ...confirmation("alice"), attachments: [uploaded] }],
		}));
		const sendMessage = vi.fn();
		if (fault === "me") me.mockImplementationOnce(() => new Promise(() => {}));
		else messages.mockImplementationOnce(() => new Promise(() => {}));
		records.set(outboxCacheKey("alice", "one", "first"), {
			request: first,
			files: [localFile],
			stage: "submitted",
			message: { ...outgoingMessage("one", "alice", first), attachments: [uploaded] },
		});
		const outbox = chatOutbox(query(), { me, messages, sendMessage } as unknown as Endpoints);
		const stop = outbox.start(
			() => "A",
			async () => false,
		);
		try {
			await vi.advanceTimersByTimeAsync(31_999);
			expect(fault === "me" ? me : messages).toHaveBeenCalledOnce();
			expect(records.size).toBe(1);
			await vi.advanceTimersByTimeAsync(1);
			expect(fault === "me" ? me : messages).toHaveBeenCalledTimes(2);
			expect(fault === "me" ? me.mock.calls[0]?.[0]?.aborted : messages.mock.calls[0]?.[2].signal.aborted).toBe(true);
			expect(records.size).toBe(0);
			expect(sendMessage).not.toHaveBeenCalled();
		} finally {
			stop();
			vi.useRealTimers();
		}
	},
);
