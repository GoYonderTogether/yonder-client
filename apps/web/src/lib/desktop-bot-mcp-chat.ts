import type { Endpoints } from "@yonder/api-client";
import type { Message, MessagePage } from "@yonder/protocol";
import {
	checkSession,
	type DirectTarget,
	directBots,
	directTarget as directTargetOf,
	failure,
	type McpOutcome,
	type McpSession,
	resolveBot,
} from "./desktop-bot-mcp-shared.ts";

/** The chat tools of the local Bot MCP: the bots, their chats, their history, and a reply. */
export type BotMcpChatTool =
	| { name: "list_bots"; arguments: Record<string, never> }
	| { name: "list_conversations"; arguments: { botId?: string; includeTaskSessions?: boolean; limit?: number } }
	| {
			name: "get_conversation_messages";
			arguments: { conversationId: string; before?: string; after?: string; limit?: number };
	  }
	| { name: "send_message"; arguments: { botId: string; message: string } }
	| { name: "get_reply"; arguments: { messageId: string; conversationId?: string } };

type Receipt = { target: DirectTarget; after?: string };
type ChatApi = Pick<Endpoints, "conversations" | "startVisit" | "sendMessage">;
type ChatOptions = Omit<McpSession, "api"> & {
	api: ChatApi;
	client: { request: (path: string, options: { signal?: AbortSignal }) => Promise<MessagePage> };
	beginSend: (requestId: number) => Promise<void>;
	rateLimit: ReturnType<typeof createBotMcpRateLimit>;
};

const MAX_RECEIPTS = 512;
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

export function createBotMcpRateLimit(now = () => performance.now()) {
	const lastSend = new Map<string, number>();
	return (botId: string): number => {
		const current = now();
		for (const [id, sentAt] of lastSend) {
			if (current - sentAt >= 1000) lastSend.delete(id);
		}
		const sentAt = lastSend.get(botId);
		if (sentAt !== undefined) return Math.ceil(1000 - (current - sentAt));
		lastSend.set(botId, current);
		return 0;
	};
}

/**
 * A task session is one of the person's own direct chats that the server titled when a task opened
 * it. The chat list already holds only this account's conversations.
 */
function isTaskSession(conversation: { title: string | null; isPrimary?: boolean }): boolean {
	return Boolean(conversation.title) && conversation.isPrimary !== true;
}

/** A page's messages in the shape a client reads: who said what, when, and the run behind it. */
function messageView(message: Message) {
	return {
		messageId: message.id,
		senderKind: message.senderKind,
		senderId: message.senderId,
		type: message.type,
		body: message.body ?? "",
		createdAt: message.createdAt,
		...(message.run
			? {
					run: {
						runId: message.run.id,
						status: message.run.status,
						userMessageId: message.run.userMessageId,
						failureReason: message.run.failureReason ?? null,
					},
				}
			: {}),
	};
}

export function createBotMcpChat({ api, client, personId, signal, isSignedIn, beginSend, rateLimit }: ChatOptions) {
	const receipts = new Map<string, Receipt>();
	signal.addEventListener("abort", () => receipts.clear(), { once: true });
	const session: McpSession = { api: api as Endpoints, personId, signal, isSignedIn };

	/** A conversation this person may read through MCP: their own Bot's direct chat, or a task session. */
	async function readableConversation(conversationId: string) {
		const { items } = await api.conversations();
		checkSession(session);
		const conversation = items.find((item) => item.id === conversationId);
		const direct = conversation ? directTargetOf(conversation, personId) : undefined;
		// Only the person's own Bot chats and task sessions; a visited stranger's Bot is not history.
		return direct?.isOwned ? direct : undefined;
	}

	async function getReply(messageId: string, conversationId?: string): Promise<McpOutcome> {
		const receipt = receipts.get(messageId);
		const target = receipt?.target ?? (conversationId ? await readableConversation(conversationId) : undefined);
		if (!target) return { error: "This message ID was not issued by the current Yonder MCP connection." };
		let after = receipt?.after ?? messageId;
		for (let pageIndex = 0; pageIndex < 5; pageIndex++) {
			const query = new URLSearchParams({ after, markRead: "false", limit: "100" });
			const page = await client.request(
				`/v1/conversations/${encodeURIComponent(target.conversationId)}/messages?${query}`,
				{ signal },
			);
			checkSession(session);
			const reply = page.items.find(
				(item) =>
					item.senderKind === "bot" && item.senderId === target.bot.memberId && item.run?.userMessageId === messageId,
			);
			// Only the chosen Bot's own reply counts: another Bot's message in the same chat is not it.
			if (reply?.run) {
				const { status, failureReason } = reply.run;
				if (status === "failed" || status === "cancelled")
					return { result: { messageId, status, ...(failureReason ? { failureReason } : {}) } };
				if (status === "completed" && !reply.streaming)
					return { result: { messageId, status, ...(reply.body ? { reply: reply.body } : {}) } };
				break;
			}
			const last = page.items.at(-1);
			if (!page.hasMore || !last || last.id === after) break;
			after = last.id;
			if (receipt) receipt.after = after;
		}
		return { result: { messageId, status: "pending" } };
	}

	async function listConversations(args: {
		botId?: string;
		includeTaskSessions?: boolean;
		limit?: number;
	}): Promise<McpOutcome> {
		const { items } = await api.conversations();
		checkSession(session);
		const limit = Math.min(Math.max(args.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
		const conversations = items
			.flatMap((conversation) => {
				const target = directTargetOf(conversation, personId);
				// Only the person's own Bots are listed; a visited stranger's Bot stays out of the list.
				if (!target?.isOwned) return [];
				if (args.botId && target.bot.memberId !== args.botId) return [];
				if (args.includeTaskSessions === false && isTaskSession(conversation)) return [];
				return [
					{
						conversationId: conversation.id,
						kind: conversation.kind,
						title: conversation.title ?? target.bot.displayName,
						botId: target.bot.memberId,
						botDisplayName: target.bot.displayName,
						isTaskSession: isTaskSession(conversation),
						lastMessageAt: conversation.lastMessageAt,
						lastMessagePreview: conversation.lastMessage?.body ?? null,
					},
				];
			})
			.sort((left, right) => (right.lastMessageAt ?? "").localeCompare(left.lastMessageAt ?? ""))
			.slice(0, limit);
		return { result: { conversations } };
	}

	async function getConversationMessages(args: {
		conversationId: string;
		before?: string;
		after?: string;
		limit?: number;
	}): Promise<McpOutcome> {
		const target = await readableConversation(args.conversationId);
		if (!target) return { error: "No readable Bot chat or task session with that ID." };
		const limit = Math.min(Math.max(args.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
		const query = new URLSearchParams({ markRead: "false", limit: String(limit) });
		if (args.after) query.set("after", args.after);
		else if (args.before) query.set("before", args.before);
		const page = await client.request(
			`/v1/conversations/${encodeURIComponent(target.conversationId)}/messages?${query}`,
			{ signal },
		);
		checkSession(session);
		return {
			result: {
				conversationId: target.conversationId,
				hasMore: page.hasMore,
				messages: page.items.map(messageView),
			},
		};
	}

	return async (requestId: number, tool: BotMcpChatTool): Promise<McpOutcome> => {
		try {
			checkSession(session);
			if (tool.name === "get_reply") return await getReply(tool.arguments.messageId, tool.arguments.conversationId);
			if (tool.name === "list_conversations") return await listConversations(tool.arguments);
			if (tool.name === "get_conversation_messages") return await getConversationMessages(tool.arguments);
			if (tool.name === "list_bots") {
				const targets = await directBots(session);
				return {
					result: {
						bots: [...targets.values()].map(({ bot, isOwned, conversationId }) => ({
							botId: bot.memberId,
							handle: bot.handle,
							displayName: bot.displayName,
							isDefault: false,
							isOwned,
							conversationId,
						})),
					},
				};
			}
			if (tool.name !== "send_message") return { error: "Unknown chat tool." };
			const target = await resolveBot(session, tool.arguments.botId);
			checkSession(session);
			if (!target) return { error: "No available direct chat with that Bot." };
			await beginSend(requestId);
			checkSession(session);
			// There is no async boundary between reserving the canonical Bot ID and starting the
			// send. Both aliases and all local MCP clients use this same desktop WebView.
			const retryAfterMs = rateLimit(target.bot.memberId);
			if (retryAfterMs) return { error: `Rate limited for this Bot. Retry in ${retryAfterMs} ms.` };
			const sent = await api.sendMessage(target.conversationId, {
				type: "text",
				body: tool.arguments.message,
				clientNonce: crypto.randomUUID(),
			});
			checkSession(session);
			receipts.set(sent.message.id, { target });
			if (receipts.size > MAX_RECEIPTS) {
				const oldest = receipts.keys().next();
				if (!oldest.done) receipts.delete(oldest.value);
			}
			return { result: { messageId: sent.message.id, conversationId: target.conversationId, status: "sent" } };
		} catch (error) {
			return failure(session, error, "Yonder did not confirm the operation. Check the chat before sending again.");
		}
	};
}

export type BotMcpOutcome = McpOutcome;
/** Every tool the chat group answers; the dispatcher in `desktop-bot-mcp.ts` routes by name. */
export type BotMcpTool = BotMcpChatTool;
