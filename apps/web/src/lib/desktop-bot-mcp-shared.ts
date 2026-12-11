import type { Endpoints } from "@yonder/api-client";
import { ApiError } from "@yonder/api-client";
import type { Conversation, ConversationMember } from "@yonder/protocol";

/**
 * The pieces every local MCP tool group shares: one direct Bot chat as a target, the session check
 * each call makes, and the one error sentence a client sees. The privacy rule lives here too — only
 * a direct chat between the signed-in person and one of their own Bots is ever a target.
 */
export interface McpSession {
	api: Endpoints;
	personId: string;
	signal: AbortSignal;
	isSignedIn: () => boolean;
}

export type McpOutcome = { result: Record<string, unknown> } | { error: string };

export type DirectTarget = { conversationId: string; bot: ConversationMember; isOwned: boolean };

export function checkSession(session: McpSession): void {
	if (session.signal.aborted || !session.isSignedIn()) throw new Error("desktop MCP session ended");
}

/**
 * The Bot a direct chat is with, when the chat is one this person may reach through MCP: a direct
 * chat with exactly one Bot, no visit, and either the person's own Bot or a public `@handle` Bot
 * they visited. A person-to-person chat, a group and a visitor's observation chat are not targets.
 */
export function directTarget(conversation: Conversation, personId: string): DirectTarget | undefined {
	if (conversation.kind !== "direct" || conversation.closedReason) return;
	if (!conversation.members.some((member) => member.kind === "person" && member.memberId === personId)) return;
	const bots = conversation.members.filter((member) => member.kind === "bot");
	const [bot] = bots;
	if (!bot || bots.length !== 1) return;
	if (conversation.visit) {
		if (conversation.visit.role !== "visitor" || conversation.visit.botId !== bot.memberId) return;
		return { conversationId: conversation.id, bot, isOwned: false };
	}
	if (conversation.members.length !== 2 || bot.botOwner !== undefined) return;
	return { conversationId: conversation.id, bot, isOwned: true };
}

/** Every direct Bot chat of this person, by Bot id, in the order the account lists them. */
export async function directBots(session: McpSession): Promise<Map<string, DirectTarget>> {
	const { items } = await session.api.conversations();
	checkSession(session);
	const targets = new Map<string, DirectTarget>();
	for (const conversation of items) {
		const target = directTarget(conversation, session.personId);
		if (target && !targets.has(target.bot.memberId)) targets.set(target.bot.memberId, target);
	}
	return targets;
}

/**
 * Resolve a Bot selector: an id from `list_bots`, or a public `@handle` the person may visit. A
 * visit is the only cloud operation available for an undiscovered handle; Yonder applies its normal
 * access and quota rules to it.
 */
export async function resolveBot(session: McpSession, selector: string): Promise<DirectTarget | undefined> {
	const bots = await directBots(session);
	if (!selector.startsWith("@")) return bots.get(selector);
	const handle = selector.slice(1).toLowerCase();
	if (!handle) return;
	const existing = [...bots.values()].find(({ bot }) => bot.handle.toLowerCase() === handle);
	if (existing) return existing;
	checkSession(session);
	const opened = await session.api.startVisit({ handle });
	checkSession(session);
	const target = directTarget(opened.conversation, session.personId);
	if (
		opened.conversation.visit?.role === "visitor" &&
		opened.bot.kind === "bot" &&
		target?.bot.memberId === opened.bot.id
	)
		return target;
}

/** The one sentence a failed call shows: a real code, never a made-up success or a bare stack. */
export function failure(session: McpSession, error: unknown, fallback: string): McpOutcome {
	if (session.signal.aborted || !session.isSignedIn())
		return { error: "Yonder desktop is signed out or local MCP is disabled." };
	if (error instanceof ApiError) {
		// The real reason travels with the code, so a caller can act on it rather than guess: a
		// key-like note, a device that is offline, a task refused for its burst.
		const reason = typeof error.details?.reason === "string" ? error.details.reason : null;
		return { error: `Yonder could not complete this operation (${error.code}${reason ? `: ${reason}` : ""}).` };
	}
	return { error: fallback };
}
