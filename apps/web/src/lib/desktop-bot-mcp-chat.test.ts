import type { Endpoints, RequestOptions } from "@yonder/api-client";
import { ApiError } from "@yonder/api-client";
import type { Conversation, ConversationMember, Message, MessagePage, Run } from "@yonder/protocol";
import { describe, expect, test, vi } from "vitest";
import { createBotMcpChat, createBotMcpRateLimit } from "./desktop-bot-mcp-chat.ts";

function member(memberId: string, kind: ConversationMember["kind"]): ConversationMember {
	return { memberId, kind, handle: memberId, displayName: memberId, avatarUrl: null };
}

const me = member("mem_me", "person");
const person = member("mem_friend", "person");
const work = { ...member("bot_work", "bot"), handle: "work" };
const second = { ...member("bot_second", "bot"), handle: "second" };
const visitor = { ...member("bot_public", "bot"), handle: "public", botOwner: null };

function conversation(
	id: string,
	kind: Conversation["kind"],
	members: ConversationMember[],
	visit?: Conversation["visit"],
): Conversation {
	return {
		id,
		kind,
		members,
		visit: visit ?? null,
		title: null,
		lastMessageAt: null,
		unreadCount: 0,
		pinned: false,
		version: 1,
	};
}

function message(id: string, sender: ConversationMember, run?: Run, body: string | null = null): Message {
	return {
		id,
		conversationId: "cnv_work",
		senderId: sender.memberId,
		senderKind: sender.kind,
		type: "text",
		body,
		attachments: [],
		replyToId: null,
		createdAt: "2026-11-29T00:00:00Z",
		editedAt: null,
		streaming: run?.status === "running",
		version: 1,
		...(run ? { run } : {}),
	};
}

function page(...items: Message[]): MessagePage {
	return { items, hasMore: false, nextCursor: null };
}

function fixture() {
	const owned = conversation("cnv_work", "direct", [me, work]);
	const ownSecond = conversation("cnv_second", "direct", [me, second]);
	const visit = {
		id: "vis_v",
		botId: visitor.memberId,
		role: "visitor",
		state: "trial",
		trialSent: 0,
		trialLimit: 3,
	} as const;
	const outward = conversation("cnv_visit", "direct", [me, person, visitor], visit);
	const conversations = vi.fn<Endpoints["conversations"]>().mockResolvedValue({
		items: [
			owned,
			ownSecond,
			conversation("cnv_friend", "direct", [me, person]),
			conversation("cnv_group", "group", [me, person, member("bot_in_group", "bot")]),
			conversation("cnv_other_member", "direct", [person, visitor]),
			conversation("cnv_wrong_private", "direct", [me, member("bot_mixed", "bot"), person]),
			{ ...outward, id: "cnv_observer", visit: { ...visit, role: "host" } },
		],
	});
	const sendMessage = vi.fn<Endpoints["sendMessage"]>().mockImplementation(async (_id, body) => ({
		message: message(`msg_${body.body}`, me),
		clientNonce: body.clientNonce,
	}));
	const startVisit = vi
		.fn<Endpoints["startVisit"]>()
		.mockRejectedValue(new ApiError({ code: "not_found", status: 404, message: "bot not found" }));
	const request = vi.fn<(path: string, options: RequestOptions) => Promise<MessagePage>>().mockResolvedValue(page());
	const beginSend = vi.fn<(id: number) => Promise<void>>().mockResolvedValue(undefined);
	const controller = new AbortController();
	let now = 0;
	const handle = createBotMcpChat({
		api: { conversations, sendMessage, startVisit },
		client: { request },
		personId: me.memberId,
		signal: controller.signal,
		isSignedIn: () => true,
		beginSend,
		rateLimit: createBotMcpRateLimit(() => now),
	});
	let requestId = 0;
	return {
		handle,
		conversations,
		sendMessage,
		startVisit,
		request,
		beginSend,
		controller,
		outward,
		advance: (milliseconds: number) => {
			now += milliseconds;
		},
		list: () => handle(++requestId, { name: "list_bots", arguments: {} }),
		send: (botId: string, body: string) =>
			handle(++requestId, { name: "send_message", arguments: { botId, message: body } }),
		reply: (messageId: string) => handle(++requestId, { name: "get_reply", arguments: { messageId } }),
		replyIn: (messageId: string, conversationId: string) =>
			handle(++requestId, { name: "get_reply", arguments: { messageId, conversationId } }),
		listChats: (arguments_ = {}) => handle(++requestId, { name: "list_conversations", arguments: arguments_ }),
		messages: (arguments_: { conversationId: string; before?: string; limit?: number }) =>
			handle(++requestId, { name: "get_conversation_messages", arguments: arguments_ }),
	};
}

describe("desktop Bot MCP chat", () => {
	test("an obsolete tool cannot fall through to sending a chat message", async () => {
		const mcp = fixture();
		const oldTool = { name: "update_model_notes", arguments: { botId: work.memberId, message: "invalid" } };
		// @ts-expect-error An outdated client may still send a retired tool name at runtime.
		expect(await mcp.handle(1, oldTool)).toEqual({ error: "Unknown chat tool." });
		expect(mcp.conversations).not.toHaveBeenCalled();
		expect(mcp.beginSend).not.toHaveBeenCalled();
		expect(mcp.sendMessage).not.toHaveBeenCalled();
	});

	test("allows owned Bot direct chats and refuses person, group, observer and unrelated IDs", async () => {
		const mcp = fixture();
		expect(await mcp.list()).toEqual({
			result: {
				bots: [work, second].map(({ memberId, handle, displayName }) => ({
					botId: memberId,
					handle,
					displayName,
					// SPEC §5.2 (2): every bot also says whether it is the owner's and which chat to use.
					isDefault: false,
					isOwned: true,
					conversationId: memberId === work.memberId ? "cnv_work" : "cnv_second",
				})),
			},
		});
		for (const id of [person.memberId, "cnv_friend", "cnv_group", "bot_in_group", "bot_mixed", visitor.memberId])
			expect(await mcp.send(id, "refused")).toHaveProperty("error");
		expect(await mcp.send("@mem_friend", "refused")).toEqual({ error: expect.stringContaining("not_found") });
		expect(mcp.sendMessage).not.toHaveBeenCalled();
		expect(mcp.beginSend).not.toHaveBeenCalled();
	});

	test("concurrent ID and handle calls share one rolling second, separately for each Bot", async () => {
		const mcp = fixture();
		const results = await Promise.all([
			mcp.send(work.memberId, "one"),
			mcp.send("@WORK", "two"),
			mcp.send(second.memberId, "other"),
		]);
		expect(results.filter((value) => "result" in value)).toHaveLength(2);
		expect(results.find((value) => "error" in value)).toEqual({
			error: "Rate limited for this Bot. Retry in 1000 ms.",
		});
		expect(mcp.sendMessage.mock.calls.map(([id]) => id).sort()).toEqual(["cnv_second", "cnv_work"]);
		mcp.advance(999);
		expect(await mcp.send(work.memberId, "limited")).toEqual({ error: "Rate limited for this Bot. Retry in 1 ms." });
		mcp.advance(1);
		expect(await mcp.send(work.memberId, "three")).toEqual({
			result: { messageId: "msg_three", conversationId: "cnv_work", status: "sent" },
		});
	});

	test("opens a public Bot visit through the normal API and limits the canonical Bot across aliases", async () => {
		const mcp = fixture();
		const { items } = await mcp.conversations();
		mcp.startVisit.mockImplementation(async () => {
			mcp.conversations.mockResolvedValue({ items: [...items, mcp.outward] });
			return {
				conversation: mcp.outward,
				bot: {
					id: visitor.memberId,
					kind: "bot",
					handle: visitor.handle,
					displayName: visitor.displayName,
					avatarUrl: null,
					bio: null,
					ownerId: person.memberId,
					isDefault: false,
					createdAt: "2026-11-29T00:00:00Z",
					version: 1,
				},
			};
		});
		expect(await mcp.send("@PUBLIC", "visit")).toEqual({
			result: { messageId: "msg_visit", conversationId: "cnv_visit", status: "sent" },
		});
		expect(mcp.startVisit).toHaveBeenCalledExactlyOnceWith({ handle: "public" });
		expect(mcp.sendMessage).toHaveBeenCalledExactlyOnceWith("cnv_visit", expect.objectContaining({ body: "visit" }));
		expect(await mcp.send(visitor.memberId, "again")).toHaveProperty("error", expect.stringContaining("Rate limited"));
	});

	test("returns only the chosen Bot’s exact reply to an MCP receipt, including a later result", async () => {
		const mcp = fixture();
		expect(await mcp.reply("msg_arbitrary")).toHaveProperty("error");
		expect(mcp.request).not.toHaveBeenCalled();
		await mcp.send(work.memberId, "one");
		const run: Run = {
			id: "run_a",
			userMessageId: "msg_one",
			messageId: "msg_reply",
			status: "completed",
			conversationId: "cnv_work",
		};
		mcp.request.mockResolvedValueOnce(
			page(
				message("msg_wrong_bot", second, run, "wrong bot"),
				message("msg_unrelated", work, { ...run, userMessageId: "msg_other" }, "different input"),
				message("msg_reply", work, { ...run, status: "running" }, "partial"),
			),
		);
		expect(await mcp.reply("msg_one")).toEqual({ result: { messageId: "msg_one", status: "pending" } });
		mcp.request.mockResolvedValueOnce(page(message("msg_reply", work, run, "the reply")));
		expect(await mcp.reply("msg_one")).toEqual({
			result: { messageId: "msg_one", status: "completed", reply: "the reply" },
		});
		expect(mcp.request).toHaveBeenCalledWith(
			"/v1/conversations/cnv_work/messages?after=msg_one&markRead=false&limit=100",
			{ signal: mcp.controller.signal },
		);
	});

	test("stopping while resolving a target prevents that request from sending", async () => {
		const mcp = fixture();
		const result = mcp.send(work.memberId, "stale");
		mcp.controller.abort();
		expect(await result).toHaveProperty("error");
		expect(mcp.sendMessage).not.toHaveBeenCalled();
	});

	test("a later poll resumes a bounded scan of a busy Bot conversation", async () => {
		const mcp = fixture();
		await mcp.send(work.memberId, "one");
		for (let index = 1; index <= 5; index++) {
			mcp.request.mockResolvedValueOnce({ ...page(message(`msg_${index}`, me)), hasMore: true });
		}
		expect(await mcp.reply("msg_one")).toEqual({ result: { messageId: "msg_one", status: "pending" } });
		await mcp.reply("msg_one");
		expect(mcp.request).toHaveBeenLastCalledWith(
			"/v1/conversations/cnv_work/messages?after=msg_5&markRead=false&limit=100",
			{ signal: mcp.controller.signal },
		);
	});
});

describe("desktop Bot MCP chat history", () => {
	test("lists only the person's own Bot chats and task sessions", async () => {
		const mcp = fixture();
		const answer = await mcp.listChats();
		if (!("result" in answer)) throw new Error("expected a result");
		const ids = (answer.result.conversations as { conversationId: string }[]).map((row) => row.conversationId);
		expect(ids.sort()).toEqual(["cnv_second", "cnv_work"]);
	});

	test("reads a chat's history with markRead=false and refuses anyone else's chat", async () => {
		const mcp = fixture();
		const message = (id: string, sender: ConversationMember, body: string): Message => ({
			id,
			conversationId: "cnv_work",
			senderId: sender.memberId,
			senderKind: sender.kind,
			type: "text",
			body,
			attachments: [],
			replyToId: null,
			createdAt: "2026-11-29T00:00:00Z",
			editedAt: null,
			streaming: false,
			version: 1,
		});
		mcp.request.mockResolvedValue(page(message("msg_1", me, "你好"), message("msg_2", work, "在。")));
		const answer = await mcp.messages({ conversationId: "cnv_work", limit: 10 });
		if (!("result" in answer)) throw new Error("expected a result");
		expect(answer.result.messages).toMatchObject([
			{ messageId: "msg_1", senderKind: "person", body: "你好" },
			{ messageId: "msg_2", senderKind: "bot", body: "在。" },
		]);
		const [path] = mcp.request.mock.calls.at(-1) ?? [];
		expect(path).toContain("markRead=false");
		expect(await mcp.messages({ conversationId: "cnv_friend" })).toEqual({
			error: "No readable Bot chat or task session with that ID.",
		});
	});

	test("finds a reply after a restart when given its conversation", async () => {
		const mcp = fixture();
		const run: Run = {
			id: "run_1",
			conversationId: "cnv_work",
			messageId: "msg_reply",
			userMessageId: "msg_sent",
			status: "completed",
		};
		mcp.request.mockResolvedValue(page(message("msg_reply", work, run, "好了。")));
		// No receipt this time: the message was sent before the service restarted.
		expect(await mcp.replyIn("msg_sent", "cnv_work")).toEqual({
			result: { messageId: "msg_sent", status: "completed", reply: "好了。" },
		});
	});
});
