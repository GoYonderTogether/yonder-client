import { QueryClient } from "@tanstack/react-query";
import { ApiClient, ApiError, createEndpoints, type Endpoints } from "@yonder/api-client";
import { beforeEach, expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { outboxCacheKey } from "../storage/chat-cache.ts";
import { chatOutbox, type OutboxRecord, outgoingMessage, type SendInput } from "./chat-outbox.ts";

const records = vi.hoisted(() => new Map<string, unknown>());
const cacheMedia = vi.hoisted(() => vi.fn());
vi.mock("../storage/media-cache.ts", () => ({ loadMedia: cacheMedia }));
vi.mock("../storage/chat-cache.ts", async (original) => ({
	...(await original<typeof import("../storage/chat-cache.ts")>()),
	listChatCache: async (prefix: string) =>
		[...records.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
	readChatCache: async (key: string) => records.get(key),
	writeChatCache: async (key: string, record: unknown) => records.set(key, record),
	updateChatCache: async (key: string, apply: (value: unknown) => unknown) => {
		const value = apply(records.get(key));
		if (value === undefined) records.delete(key);
		else records.set(key, value);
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
	const api = { me: async () => alice, sendMessage, uploadAttachment } as unknown as Endpoints;
	const firstOutbox = chatOutbox(query(), api);
	const stop = firstOutbox.start(
		() => "alice-token",
		async () => true,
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

	const restarted = chatOutbox(query(), api);
	const stopRestarted = restarted.start(
		() => "alice-token",
		async () => true,
	);
	try {
		await vi.waitFor(() => expect(records.has(key)).toBe(false));
		expect(onDelivered).not.toHaveBeenCalled();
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
				message: { ...outgoingMessage("one", "alice", message), id: "posted" },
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
	const outbox = chatOutbox(query(), { me: async () => alice, sendMessage, uploadAttachment } as unknown as Endpoints);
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
