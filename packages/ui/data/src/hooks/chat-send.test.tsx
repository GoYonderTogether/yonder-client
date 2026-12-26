// @vitest-environment jsdom
import { dehydrate, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { ApiClient, createEndpoints, type Endpoints } from "@yonder/api-client";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { clearChatCache } from "../storage/chat-cache.ts";
import { useSendMessage } from "./chat.ts";
import { chatOutbox, outgoingMessage } from "./chat-outbox.ts";

let api: Endpoints;
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));

const input = { type: "text", body: "Friday", clientNonce: "option:meeting" } as const;
const alice = { member: { id: "alice" } };
const receipt = { ...outgoingMessage("one", "alice", input), id: "real", version: 1, pending: false };
const question = {
	...receipt,
	id: "meeting",
	senderId: "bot",
	clientNonce: null,
	options: ["Friday", "Saturday"],
	createdAt: "2025-01-01T00:00:00Z",
};
const posted = { message: receipt, clientNonce: input.clientNonce };
const mockSend = vi.fn(async () => posted);
function setup(
	endpoints = { me: async () => alice, sendMessage: mockSend } as unknown as Endpoints,
	token = () => "A",
) {
	api = endpoints;
	const client = new QueryClient();
	client.setQueryData(keys.me(), alice);
	client.setQueryData(keys.messages.latest("one"), { pages: [{ items: [question] }], pageParams: [undefined] });
	const stop = chatOutbox(client, api).start(token, async () => false);
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	const { result, unmount } = renderHook(() => useSendMessage("one", "alice"), { wrapper });
	return {
		client,
		send: result.current.mutateAsync,
		sendToItem: result.current.sendToItem,
		close: () => {
			stop();
			unmount();
			client.clear();
		},
	};
}

afterEach(() => {
	onlineManager.setOnline(true);
	mockSend.mockReset();
});

test("a direct answer cannot silently retry a 401 with the other account's cookie", async () => {
	let token = "A";
	const requests: string[] = [];
	const http = new ApiClient({
		baseUrl: "https://chat.test",
		appVersion: "test",
		clientKind: "web",
		tokens: {
			getAccessToken: () => token,
			setAccessToken: (value) => {
				token = value ?? "";
			},
		},
		async fetch(url, init) {
			if (url.endsWith("/me")) return Response.json(alice);
			if (url.endsWith("/auth/refresh")) return Response.json({ accessToken: "B" });
			requests.push(new Headers(init.headers).get("authorization") ?? "");
			return Response.json({ error: { code: "unauthenticated" } }, { status: 401 });
		},
	});
	const { send, close } = setup(createEndpoints(http), () => token);
	try {
		await act(async () => {
			await expect(send(input)).rejects.toMatchObject({ status: 401 });
		});
		expect(requests).toEqual(["Bearer A"]);
		expect(token).toBe("A");
	} finally {
		close();
	}
});

test("offline answers are neither paused nor posted on reconnect", async () => {
	const { client, send, close } = setup();
	try {
		onlineManager.setOnline(false);
		await act(async () => {
			await expect(send(input)).rejects.toThrow("offline");
		});
		expect(dehydrate(client).mutations).toEqual([]);
		onlineManager.setOnline(true);
		await client.resumePausedMutations();
		expect(mockSend).not.toHaveBeenCalled();
	} finally {
		close();
	}
});

test.each(["member", "token", "generation"])(
	"a changed %s blocks the answer even with a stale me cache",
	async (change) => {
		let token = "A";
		const me = async () => {
			if (change === "token") token = "B";
			if (change === "generation") await clearChatCache();
			return change === "member" ? { member: { id: "bob" } } : alice;
		};
		const { send, close } = setup({ me, sendMessage: mockSend } as unknown as Endpoints, () => token);
		try {
			await act(async () => {
				await expect(send(input)).rejects.toThrow("session_changed");
			});
			expect(mockSend).not.toHaveBeenCalled();
		} finally {
			close();
		}
	},
);

test("one in-flight answer per question, and a different confirmed value cannot count as success", async () => {
	const { send, close } = setup();
	const other = { ...input, body: "Saturday" };
	try {
		await act(async () => {
			const first = send(input);
			await expect(send(other)).rejects.toThrow("send_in_progress");
			await expect(first).resolves.toEqual(posted);
			await expect(send(other)).rejects.toThrow("answer_conflict");
		});
		expect(mockSend).toHaveBeenCalledExactlyOnceWith("one", input, { retried: true });
	} finally {
		close();
	}
});

test.each(["options", "questionCard", "interruption", "recall", "deleted"])(
	"an intervening %s during authentication expires the original tap",
	async (kind) => {
		const me = async () => {
			const next = {
				...receipt,
				id: "later",
				clientNonce: "other",
				senderId: kind === "interruption" ? "alice" : "bot",
				...(kind === "options" && { options: ["Monday"] }),
				...(kind === "questionCard" && { questionCard: { state: "open" } }),
			};
			const items =
				kind === "deleted" ? [] : kind === "recall" ? [{ ...question, recalled: { by: "sender" } }] : [question, next];
			client.setQueryData(keys.messages.latest("one"), { pages: [{ items }], pageParams: [undefined] });
			return alice;
		};
		const { client, send, close } = setup({ me, sendMessage: mockSend } as unknown as Endpoints);
		try {
			await act(async () => {
				await expect(send(input)).rejects.toThrow("answer_expired");
			});
			expect(mockSend).not.toHaveBeenCalled();
		} finally {
			close();
		}
	},
);

test("a disconnect during identity verification expires an answer even after immediate reconnect", async () => {
	const me = async () => {
		onlineManager.setOnline(false);
		onlineManager.setOnline(true);
		return alice;
	};
	const { send, close } = setup({ me, sendMessage: mockSend } as unknown as Endpoints);
	try {
		await act(async () => {
			await expect(send(input)).rejects.toThrow("offline");
		});
		expect(mockSend).not.toHaveBeenCalled();
	} finally {
		close();
	}
});

test("an event confirming the same answer recovers a lost HTTP result", async () => {
	const { client, send, close } = setup();
	mockSend.mockImplementationOnce(async () => {
		client.setQueryData(keys.messages.latest("one"), {
			pages: [{ items: [question, receipt] }],
			pageParams: [undefined],
		});
		throw new Error("offline");
	});
	try {
		await act(async () => {
			await expect(send(input)).resolves.toEqual(posted);
			await expect(send(input)).resolves.toEqual(posted);
		});
		expect(mockSend).toHaveBeenCalledOnce();
	} finally {
		close();
	}
});

test.each(["owner", "generation", "token"])(
	"late success after a changed %s cannot update the new history or complete the mutation",
	async (change) => {
		let token = "A";
		const { client, send, close } = setup(undefined, () => token);
		const empty = { pages: [{ items: [] }], pageParams: [undefined] };
		mockSend.mockImplementationOnce(async () => {
			if (change === "generation") await clearChatCache();
			if (change === "owner") client.setQueryData(keys.me(), { member: { id: "bob" } });
			if (change === "token") token = "B";
			client.setQueryData(keys.messages.latest("one"), empty);
			return posted;
		});
		try {
			await act(async () => {
				await expect(send(input)).rejects.toThrow("session_changed");
			});
			expect(client.getQueryData(keys.messages.latest("one"))).toEqual(empty);
		} finally {
			close();
		}
	},
);

test("explicitly linked text goes once to the item, preserving the nonce but not main-chat IDs", async () => {
	const body = {
		type: "text",
		body: "Friday",
		clientNonce: "followup",
		replyToId: "main-message",
		recordingId: "main-recording",
	} as const;
	const posted = { ...outgoingMessage("topic", "alice", body), id: "posted", version: 1, pending: false };
	const sendMessage = vi.fn(async () => ({ message: posted, clientNonce: body.clientNonce }));
	const conversation = { id: "topic", kind: "direct", members: [{ memberId: "alice", kind: "person" }] };
	const openItemSession = vi.fn(async () => ({ conversation }));
	const { sendToItem, close } = setup({ me: async () => alice, openItemSession, sendMessage } as unknown as Endpoints);
	try {
		await sendToItem("item", body);
		expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
			"topic",
			{ type: "text", body: "Friday", clientNonce: "followup" },
			expect.anything(),
		);
		conversation.id = "one";
		await expect(sendToItem("item", body)).rejects.toThrow("item_conversation_unavailable");
		openItemSession.mockRejectedValueOnce(new Error("offline"));
		await expect(sendToItem("item", body)).rejects.toThrow("offline");
		expect(sendMessage).toHaveBeenCalledTimes(1);
	} finally {
		close();
	}
});
