import type { Endpoints, RequestOptions } from "@yonder/api-client";
import { ApiError } from "@yonder/api-client";
import type { Conversation, ConversationMember, MessagePage } from "@yonder/protocol";

export type BotMcpTool =
	| { name: "list_bots"; arguments: Record<string, never> }
	| { name: "send_message"; arguments: { botId: string; message: string } }
	| { name: "get_reply"; arguments: { messageId: string } };

export type BotMcpOutcome = { result: Record<string, unknown> } | { error: string };

type Target = { conversationId: string; bot: ConversationMember };
type Receipt = { target: Target; after?: string };
type ChatOptions = {
	api: Pick<Endpoints, "conversations" | "startVisit" | "sendMessage">;
	client: { request: (path: string, options: RequestOptions) => Promise<MessagePage> };
	personId: string;
	signal: AbortSignal;
	isSignedIn: () => boolean;
	beginSend: (requestId: number) => Promise<void>;
	rateLimit: ReturnType<typeof createBotMcpRateLimit>;
};

const MAX_RECEIPTS = 512;

function botTarget(conversation: Conversation, personId: string): Target | undefined {
	if (conversation.kind !== "direct" || conversation.closedReason) return;
	if (!conversation.members.some((member) => member.kind === "person" && member.memberId === personId)) return;
	const bots = conversation.members.filter((member) => member.kind === "bot");
	const [bot] = bots;
	if (!bot || bots.length !== 1) return;
	if (conversation.visit) {
		if (conversation.visit.role !== "visitor" || conversation.visit.botId !== bot.memberId) return;
	} else if (conversation.members.length !== 2 || bot.botOwner !== undefined) {
		return;
	}
	return { conversationId: conversation.id, bot };
}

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

export function createBotMcpChat({ api, client, personId, signal, isSignedIn, beginSend, rateLimit }: ChatOptions) {
	const receipts = new Map<string, Receipt>();
	signal.addEventListener("abort", () => receipts.clear(), { once: true });

	function checkSession() {
		if (signal.aborted || !isSignedIn()) throw new Error("desktop MCP session ended");
	}

	async function directBots() {
		const { items } = await api.conversations();
		checkSession();
		const targets = new Map<string, Target>();
		for (const conversation of items) {
			const target = botTarget(conversation, personId);
			if (target && !targets.has(target.bot.memberId)) targets.set(target.bot.memberId, target);
		}
		return targets;
	}

	async function resolveBot(selector: string) {
		const bots = await directBots();
		if (!selector.startsWith("@")) return bots.get(selector);
		const handle = selector.slice(1).toLowerCase();
		if (!handle) return;
		const existing = [...bots.values()].find(({ bot }) => bot.handle.toLowerCase() === handle);
		if (existing) return existing;
		// Visiting is the only cloud operation available for an undiscovered public handle.
		// Yonder resolves it as a Bot and applies its normal access and quota rules.
		checkSession();
		const opened = await api.startVisit({ handle });
		checkSession();
		const target = botTarget(opened.conversation, personId);
		if (
			opened.conversation.visit?.role === "visitor" &&
			opened.bot.kind === "bot" &&
			target?.bot.memberId === opened.bot.id
		)
			return target;
	}

	async function getReply(messageId: string): Promise<BotMcpOutcome> {
		const receipt = receipts.get(messageId);
		if (!receipt) return { error: "This message ID was not issued by the current Yonder MCP connection." };
		const { target } = receipt;
		let after = receipt.after ?? messageId;
		for (let pageIndex = 0; pageIndex < 5; pageIndex++) {
			const query = new URLSearchParams({ after, markRead: "false", limit: "100" });
			const page = await client.request(
				`/v1/conversations/${encodeURIComponent(target.conversationId)}/messages?${query}`,
				{ signal },
			);
			checkSession();
			const reply = page.items.find(
				(item) =>
					item.senderKind === "bot" && item.senderId === target.bot.memberId && item.run?.userMessageId === messageId,
			);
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
			receipt.after = after;
		}
		return { result: { messageId, status: "pending" } };
	}

	return async (requestId: number, tool: BotMcpTool): Promise<BotMcpOutcome> => {
		try {
			checkSession();
			if (tool.name === "get_reply") return await getReply(tool.arguments.messageId);
			if (tool.name === "list_bots") {
				const targets = await directBots();
				return {
					result: {
						bots: [...targets.values()].map(({ bot }) => ({
							botId: bot.memberId,
							handle: bot.handle,
							displayName: bot.displayName,
						})),
					},
				};
			}
			const target = await resolveBot(tool.arguments.botId);
			checkSession();
			if (!target) return { error: "No available direct chat with that Bot." };
			await beginSend(requestId);
			checkSession();
			// There is no async boundary between reserving the canonical Bot ID and starting the
			// send. Both aliases and all local MCP clients use this same desktop WebView.
			const retryAfterMs = rateLimit(target.bot.memberId);
			if (retryAfterMs) return { error: `Rate limited for this Bot. Retry in ${retryAfterMs} ms.` };
			const sent = await api.sendMessage(target.conversationId, {
				type: "text",
				body: tool.arguments.message,
				clientNonce: crypto.randomUUID(),
			});
			checkSession();
			receipts.set(sent.message.id, { target });
			if (receipts.size > MAX_RECEIPTS) {
				const oldest = receipts.keys().next();
				if (!oldest.done) receipts.delete(oldest.value);
			}
			return { result: { messageId: sent.message.id, status: "sent" } };
		} catch (error) {
			if (signal.aborted || !isSignedIn()) return { error: "Yonder desktop is signed out or local MCP is disabled." };
			if (error instanceof ApiError) return { error: `Yonder could not complete this operation (${error.code}).` };
			return { error: "Yonder did not confirm the operation. Check the chat before sending again." };
		}
	};
}
