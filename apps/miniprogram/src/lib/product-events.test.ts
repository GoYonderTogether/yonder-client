import type { ApiClient } from "@yonder/api-client";
import { afterEach, expect, test, vi } from "vitest";
import { createChatOutbox, type OutboxMessage } from "./chat-outbox";
import {
	bindProductAction,
	endProductSession,
	productEvent,
	productNetwork,
	startProductSession,
} from "./product-events";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@tarojs/taro", () => ({
	default: {
		getUserCryptoManager: () => ({
			getRandomValues: ({ success }: { success: (data: { randomValues: ArrayBuffer }) => void }) =>
				success({ randomValues: crypto.getRandomValues(new Uint8Array(16)).buffer }),
		}),
		getStorageSync: (key: string) => store.get(key),
		setStorageSync: (key: string, value: unknown) => store.set(key, value),
	},
}));

afterEach(() => {
	endProductSession();
	store.clear();
});

const epoch = "00000000-0000-4000-8000-000000000001";
function fixture(consent: unknown) {
	const posts: Record<string, unknown>[] = [];
	const request = vi.fn(async (path: string, options: { body?: Record<string, unknown> }) => {
		if (path === "/v1/product-events/consent") return consent;
		if (options.body) posts.push(options.body);
	});
	const client = { accessToken: "synthetic", request: request as ApiClient["request"] };
	return { posts, request, client };
}

test("pending, unavailable, disabled and malformed consent cannot start or backfill a session", async () => {
	for (const consent of [
		undefined,
		{ enabled: "true" },
		{ enabled: false, epoch },
		{ enabled: true },
		{ enabled: true, epoch: "bogus" },
		{ enabled: true, epoch: 5 },
	]) {
		const { client, posts } = fixture(consent);
		await startProductSession(client, true);
		productEvent("photo_choose", "success");
		expect(posts).toEqual([]);
	}
	const { client, posts } = fixture({ enabled: true, epoch });
	const pending = startProductSession(client, false);
	const late = bindProductAction("photo_choose");
	await pending;
	late?.("success");
	expect(posts).toEqual([]);
});

test("late consent and late actions cannot cross accounts, sign-out or withdrawal", async () => {
	const first = fixture({ enabled: true, epoch });
	const second = fixture({ enabled: true, epoch });
	const pending = startProductSession(first.client, true);
	await startProductSession(second.client, true);
	await pending;
	expect(first.posts).toEqual([]);
	expect(second.posts).toHaveLength(1);
	const finish = bindProductAction("device_grant");
	await startProductSession(first.client, false);
	finish?.("success");
	expect(first.posts).toEqual([]);
	first.request.mockRejectedValueOnce({ status: 403 });
	productEvent("photo_choose", "started");
	await Promise.resolve();
	productEvent("photo_choose", "success");
	expect(first.posts).toEqual([]);
	await startProductSession(first.client, false);
	endProductSession();
	productEvent("device_grant", "success");
	expect(first.posts).toEqual([]);
});

test("manual image retry, queue and matching receipt emit only enums once; older pending messages stay unobserved", async () => {
	const { client, posts } = fixture({ enabled: true, epoch });
	const outbox = createChatOutbox({
		source: "synthetic",
		owner: () => "owner",
		ready: () => false,
		send: vi.fn(),
		upload: vi.fn(),
	});
	const row = {
		clientNonce: "nonce",
		senderId: "owner",
		conversationId: "hidden",
		attachments: [{ kind: "image" }],
		body: "private",
		sendFailed: true,
	} as OutboxMessage;
	outbox.enqueue(row, []);
	productNetwork("3g");
	await startProductSession(client, true);
	productEvent("unexpected" as "login", "success");
	productEvent("login", "unexpected" as "success");
	outbox.confirm(row);
	outbox.enqueue(row, []);
	outbox.enqueue(row, []);
	outbox.confirm({ ...row, senderId: "peer" });
	outbox.confirm(row);
	outbox.confirm(row);
	const session = posts[0].session;
	expect(session).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	expect(posts).toEqual(
		[
			["login", "success"],
			["photo_retry", "started"],
			["photo_retry", "success"],
			["message_queue", "success"],
			["message_ack", "success"],
		].map(([action, result], index) => ({
			action,
			result,
			seq: index + 1,
			device: "miniprogram",
			epoch,
			network: "weak",
			session,
		})),
	);
});

test("token changes, re-enabling and stale replies never carry an action into the new grant", async () => {
	const { client, posts, request } = fixture({ enabled: true, epoch });
	await startProductSession(client, false);
	const done = bindProductAction("device_grant");
	client.accessToken = "other";
	done?.("success");
	productEvent("message_queue", "success");
	expect(posts).toEqual([]);
	const next = "00000000-0000-4000-8000-000000000002";
	request.mockResolvedValueOnce({ enabled: true, epoch: next });
	await startProductSession(client, false);
	done?.("success");
	productEvent("message_queue", "success");
	expect(posts).toEqual([expect.objectContaining({ epoch: next, seq: 1, action: "message_queue" })]);
});

test("late refusal from a withdrawn epoch cannot end a new grant or replay an old completion", async () => {
	const { client, posts, request } = fixture({ enabled: true, epoch });
	await startProductSession(client, false);
	const late = bindProductAction("photo_choose");
	let refuse = () => {};
	request.mockImplementationOnce(
		() =>
			new Promise<never>((_, reject) => {
				refuse = () => reject({ status: 403 });
			}),
	);
	productEvent("photo_choose", "started");
	const next = "00000000-0000-4000-8000-000000000003";
	request.mockResolvedValueOnce({ enabled: true, epoch: next });
	await startProductSession(client, false);
	refuse();
	await Promise.resolve();
	late?.("success");
	productEvent("message_queue", "success");
	expect(posts).toEqual([expect.objectContaining({ action: "message_queue", epoch: next, seq: 1 })]);
});
