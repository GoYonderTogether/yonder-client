// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ConfirmConnectorRequest, ConnectorFollowUp, ConnectorRequestView } from "@yonder/protocol";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { applyServerEvent } from "../realtime/events.ts";
import { chatOutbox } from "./chat-outbox.ts";
import { useConnectorFollowUps, useConnectorRequestActions } from "./connector-requests.ts";

const api = vi.hoisted(() => ({
	me: vi.fn(),
	connectorFollowUps: vi.fn(),
	sendMessage: vi.fn(),
	continueConnectorRequest: vi.fn(),
	confirmConnectorRequest: vi.fn(),
}));
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));
const queued = vi.hoisted(() => vi.fn());
vi.mock("../storage/chat-cache.ts", async (original) => ({
	...(await original<typeof import("../storage/chat-cache.ts")>()),
	listChatCache: queued,
}));

test("a late continue response cannot replace the started state from the socket", async () => {
	const request: ConnectorRequestView = {
		id: "request",
		connectorIds: ["local-files"],
		reason: "Read a file",
		state: "granted",
		deviceId: "device",
		deviceName: "Desktop",
		connectionIds: ["local"],
		failure: null,
		continuation: "failed",
	};
	const client = new QueryClient();
	const key = keys.connectorRequest(request.id);
	client.setQueryData(key, request);
	let finish: () => void = () => {};
	api.continueConnectorRequest.mockReturnValueOnce(
		new Promise<ConnectorRequestView>((resolve) => {
			finish = () => resolve({ ...request, continuation: "pending" });
		}),
	);
	const { result, unmount } = renderHook(() => useConnectorRequestActions(), {
		wrapper: ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={client}>{children}</QueryClientProvider>
		),
	});
	const completion = result.current.resume.mutateAsync(request.id);
	await waitFor(() => expect(api.continueConnectorRequest).toHaveBeenCalledWith(request.id));
	applyServerEvent(client, {
		type: "connector_request.updated",
		eventId: "started",
		at: "2026-11-20T00:00:00Z",
		request: { ...request, continuation: "started" },
	});
	await act(async () => {
		finish();
		await completion;
	});
	expect(client.getQueryData(key)).toMatchObject({ continuation: "started" });
	unmount();
	client.clear();
});

test("subset confirmations omit legacy connector IDs and never fall back after rejection", async () => {
	const client = new QueryClient();
	const { result, unmount } = renderHook(() => useConnectorRequestActions(), {
		wrapper: ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={client}>{children}</QueryClientProvider>
		),
	});
	api.confirmConnectorRequest.mockRejectedValueOnce(new Error("request_changed"));
	const body = {
		deviceId: "mac",
		requestedCapabilities: ["readFiles", "fileTools"],
		selectedCapabilities: ["readFiles"],
		dispatchSeq: 0,
	} satisfies ConfirmConnectorRequest;
	await act(async () => {
		await expect(result.current.confirm.mutateAsync({ id: "request", ...body })).rejects.toThrow("request_changed");
	});
	expect(api.confirmConnectorRequest).toHaveBeenCalledExactlyOnceWith("request", body);
	unmount();
	client.clear();
});

const review = {
	kind: "review",
	conversationId: "private",
	messageId: "approved",
	requestId: "card",
	connectorId: "custom:reader",
	connectionId: "grant",
	revision: 4,
	deviceId: "mac",
	source: "wechat",
	clientNonce: "connector-follow-up:card:plan",
	scopePlan: { goalId: "goal", scheduleId: "plan" },
} satisfies ConnectorFollowUp;
const request = {
	kind: "request",
	messageId: "qq",
	conversationId: "private",
	clientNonce: "connector-follow-up:qq:qq",
	source: "qq",
} satisfies ConnectorFollowUp;
const continuation = {
	kind: "continuation",
	continuation: "failed",
	conversationId: "private",
	messageId: "approved",
	requestId: "card",
	connectorId: "custom:reader",
	connectionId: "grant",
	revision: 4,
	deviceId: "mac",
} satisfies ConnectorFollowUp;

async function follow(item: ConnectorFollowUp) {
	vi.resetAllMocks();
	queued.mockResolvedValue([]);
	const client = new QueryClient();
	const me = { member: { id: "owner" } };
	client.setQueryData(keys.me(), me);
	api.me.mockResolvedValue(me);
	api.connectorFollowUps.mockResolvedValue({ items: [item] });
	const stop = chatOutbox(client, api as unknown as Parameters<typeof chatOutbox>[1]).start(
		() => "fixture",
		async () => false,
	);
	const { result, unmount } = renderHook(() => useConnectorFollowUps(), {
		wrapper: ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={client}>{children}</QueryClientProvider>
		),
	});
	await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
	expect(api.sendMessage).not.toHaveBeenCalled();
	expect(api.continueConnectorRequest).not.toHaveBeenCalled();
	const control = new AbortController();
	return {
		client,
		run: () => result.current.act(item, "Visible reply", control.signal),
		control,
		close: () => {
			expect(api.confirmConnectorRequest).not.toHaveBeenCalled();
			stop();
			unmount();
			client.clear();
		},
	};
}

test("a private follow-up never jumps ahead of a message already in the local outbox", async () => {
	const { run, close } = await follow(request);
	queued.mockResolvedValue([
		{ request: { type: "text", body: "Earlier", clientNonce: "pending" }, message: { pending: true } },
	]);
	await expect(run()).rejects.toThrow("outbox_pending");
	expect(api.sendMessage).not.toHaveBeenCalled();
	close();
});

test.each([review, request])(
	"an explicit $kind quotes its original message using the server nonce and waits for a receipt",
	async (item) => {
		const { run, client, close } = await follow(item);
		const payload = { type: "text", body: "Visible reply", replyToId: item.messageId, clientNonce: item.clientNonce };
		api.sendMessage.mockImplementation(async () => {
			api.connectorFollowUps.mockResolvedValue({ items: [] });
			return {
				clientNonce: item.clientNonce,
				message: {
					...payload,
					id: "accepted",
					conversationId: "private",
					senderKind: "person",
					senderId: "owner",
					attachments: [],
				},
			};
		});
		await act(async () => {
			expect(await run()).toBe(true);
		});
		expect(api.sendMessage).toHaveBeenCalledExactlyOnceWith("private", payload, { retried: true });
		expect(api.continueConnectorRequest).not.toHaveBeenCalled();
		expect(client.getQueryData(keys.connectors.followUps())).toEqual({ items: [] });
		close();
	},
);
test.each([
	{ clientNonce: "new" },
	{ conversationId: "other" },
	{ messageId: "other" },
	{ source: "other" },
	{ connectionId: "other" },
	{ deviceId: "other" },
	{ connectorId: "custom:other" },
	{ revision: 5 },
	{ requestId: "other" },
	{ scopePlan: { scheduleId: "other", goalId: "goal" } },
])("a replaced review action cannot send (%o)", async (change) => {
	const { run, close } = await follow(review);
	api.connectorFollowUps.mockResolvedValue({ items: [{ ...review, ...change }] });
	await act(async () => expect(await run()).toBe(false));
	expect(api.sendMessage).not.toHaveBeenCalled();
	expect(api.continueConnectorRequest).not.toHaveBeenCalled();
	close();
});
test.each(["leave", "account", "offline", "pending"] as const)(
	"a %s during eligibility verification does not requeue the old approval",
	async (scenario) => {
		const { run, close, control, client } = await follow(continuation);
		api.connectorFollowUps.mockImplementationOnce(async () => {
			if (scenario === "leave") control.abort();
			if (scenario === "account") client.setQueryData(keys.me(), { member: { id: "other" } });
			if (scenario === "offline") onlineManager.setOnline(false);
			return { items: [{ ...continuation, continuation: scenario === "pending" ? "pending" : "failed" }] };
		});
		try {
			await act(async () => {
				if (scenario === "offline") await expect(run()).rejects.toThrow("offline");
				else expect(await run()).toBe(false);
			});
		} finally {
			onlineManager.setOnline(true);
		}
		expect(api.continueConnectorRequest).not.toHaveBeenCalled();
		expect(api.sendMessage).not.toHaveBeenCalled();
		close();
	},
);
test("a granted, failed card only continues the exact existing request", async () => {
	const { run, client, close } = await follow(continuation);
	api.continueConnectorRequest.mockResolvedValue({
		id: continuation.requestId,
		state: "granted",
		continuation: "pending",
	});
	await act(async () => expect(await run()).toBe(false));
	expect(api.continueConnectorRequest).toHaveBeenCalledExactlyOnceWith(continuation.requestId);
	expect(api.sendMessage).not.toHaveBeenCalled();
	expect(client.getQueryData(keys.connectorRequest(continuation.requestId))).toMatchObject({
		state: "granted",
		continuation: "pending",
	});
	close();
});
