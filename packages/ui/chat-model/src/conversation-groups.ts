import type { Conversation, Member } from "@yonder/protocol";
import { ownedBotFor } from "./bot-label.ts";
import { conversationPeer } from "./conversation-peer.ts";

export interface ConversationGroupContext {
	personId: string | undefined;
	/** The signed-in person's main Bot. */
	bot: Member | null | undefined;
	contacts: readonly Member[] | undefined;
}

export type ChatKind = "own-bot" | "visit" | "person" | "foreign-bot" | "group" | "system";

/** Which page a conversation belongs to: own Bots and incoming visits are the AI page, the rest People. */
export function classifyConversation(conversation: Conversation, ctx: ConversationGroupContext): ChatKind {
	if (conversation.kind === "system") return "system";
	if (conversation.kind === "group") return "group";
	if (conversation.visit?.role === "host") return "visit";
	if (conversation.isPrimary) return "own-bot";
	const peer = conversationPeer(conversation, ctx.personId);
	if (peer?.kind !== "bot") return "person";
	return ownedBotFor(peer.memberId, ctx.personId, ctx.bot ?? undefined, ctx.contacts) ? "own-bot" : "foreign-bot";
}

/** One People row: a person and their Bot share it, so `chat` is the person's chat and `pair` their Bot's. */
export interface PeopleRow {
	/** The conversation the row opens. */
	chat: Conversation;
	/** The other half of a person-and-Bot pair. */
	pair: Conversation | null;
	kind: "person" | "foreign-bot" | "group" | "system";
}

const handleKey = (handle: string | null | undefined) => handle?.trim().toLowerCase() || null;
const recency = (conversation: Conversation) => conversation.lastMessage?.createdAt ?? "";

function botOwnerHandle(conversation: Conversation, personId: string | undefined) {
	return handleKey(conversationPeer(conversation, personId)?.botOwner?.handle);
}

/**
 * The People list: one row per person with their Bot folded in, a stranger's Bot or a group on its
 * own. A Bot is attached to a person by the owner handle the server shows next to it; a Bot with no
 * visible owner keeps its own row.
 */
export function peopleRows(items: readonly Conversation[] | undefined, ctx: ConversationGroupContext): PeopleRow[] {
	const rows: PeopleRow[] = [];
	const people = new Map<string, PeopleRow>();
	const bots: Conversation[] = [];
	for (const conversation of items ?? []) {
		if (conversation.hiddenFromMessages) continue;
		const kind = classifyConversation(conversation, ctx);
		if (kind === "own-bot" || kind === "visit") continue;
		if (kind === "foreign-bot") {
			bots.push(conversation);
			continue;
		}
		const row: PeopleRow = { chat: conversation, pair: null, kind };
		rows.push(row);
		const handle = kind === "person" ? handleKey(conversationPeer(conversation, ctx.personId)?.handle) : null;
		if (handle) people.set(handle, row);
	}
	for (const conversation of bots) {
		const owner = botOwnerHandle(conversation, ctx.personId);
		const row = owner ? people.get(owner) : undefined;
		if (row && !row.pair) row.pair = conversation;
		else rows.push({ chat: conversation, pair: null, kind: "foreign-bot" });
	}
	// A chat nobody has spoken in yet stays in the contacts until someone does.
	const spoken = (conversation: Conversation) => Boolean(conversation.lastMessage) || conversation.unreadCount > 0;
	const shown = rows.filter((row) => row.kind !== "person" || spoken(row.chat) || (row.pair && spoken(row.pair)));
	const latest = (row: PeopleRow) =>
		row.pair && recency(row.pair) > recency(row.chat) ? recency(row.pair) : recency(row.chat);
	const pinned = (row: PeopleRow) => Number(row.chat.pinned || Boolean(row.pair?.pinned));
	return shown.sort((a, b) => pinned(b) - pinned(a) || latest(b).localeCompare(latest(a)));
}

/** The person's chat and Bot chat that sit together in one row, for the person-or-Bot switch. */
export function pairInRows(
	rows: readonly PeopleRow[],
	conversationId: string | null | undefined,
): { person: Conversation; bot: Conversation } | null {
	const row = rows.find((item) => item.pair && [item.chat.id, item.pair.id].includes(conversationId ?? ""));
	return row?.pair ? { person: row.chat, bot: row.pair } : null;
}

export function peoplePair(
	items: readonly Conversation[] | undefined,
	ctx: ConversationGroupContext,
	conversationId: string | null | undefined,
) {
	return pairInRows(peopleRows(items, ctx), conversationId);
}

export interface UnreadMark {
	count: number;
	dot: boolean;
}

function unreadOf(conversations: readonly Conversation[]): UnreadMark {
	let count = 0;
	let mutedUnread = false;
	for (const conversation of conversations) {
		const unread = conversation.unreadCount ?? 0;
		if (conversation.muted) mutedUnread ||= unread > 0;
		else count += unread;
	}
	return { count, dot: count === 0 && mutedUnread };
}

/** The People tab's mark: everything outside the AI page, with muted chats only as a dot. */
export function peopleUnread(items: readonly Conversation[] | undefined, ctx: ConversationGroupContext): UnreadMark {
	return unreadOf(
		(items ?? []).filter((conversation) => {
			if (conversation.hiddenFromMessages) return false;
			const kind = classifyConversation(conversation, ctx);
			return kind !== "own-bot" && kind !== "visit";
		}),
	);
}

/** The AI tab's mark: the main Bot, the other own Bots and incoming visits. */
export function aiUnread(items: readonly Conversation[] | undefined, ctx: ConversationGroupContext): UnreadMark {
	return unreadOf(
		(items ?? []).filter((conversation) => {
			const kind = classifyConversation(conversation, ctx);
			return !conversation.hiddenFromMessages && (kind === "own-bot" || kind === "visit");
		}),
	);
}

export interface AiConversations {
	main: Conversation | undefined;
	/** The other own Bots' chats, most recent first. */
	others: Conversation[];
	visits: Conversation[];
}

export function aiConversations(
	items: readonly Conversation[] | undefined,
	ctx: ConversationGroupContext,
): AiConversations {
	const own = (items ?? []).filter((conversation) => classifyConversation(conversation, ctx) === "own-bot");
	const main =
		own.find((conversation) => conversation.isPrimary) ??
		own.find((conversation) => {
			const peer = conversationPeer(conversation, ctx.personId);
			return peer?.memberId === ctx.bot?.id;
		});
	return {
		main,
		others: own
			.filter((conversation) => conversation !== main && !conversation.hiddenFromMessages)
			.sort((a, b) => recency(b).localeCompare(recency(a))),
		visits: (items ?? []).filter(
			(conversation) => !conversation.hiddenFromMessages && classifyConversation(conversation, ctx) === "visit",
		),
	};
}

/** A picker lists Bot identities, not every direct conversation associated with each Bot. */
export function aiBotChoices(
	{ main, others }: Pick<AiConversations, "main" | "others">,
	ctx: ConversationGroupContext,
): Conversation[] {
	const seen = new Set<string>();
	return (main ? [main, ...others] : others).filter((conversation) => {
		const peer = conversationPeer(conversation, ctx.personId);
		const botId = peer?.kind === "bot" ? peer.memberId : conversation === main ? ctx.bot?.id : undefined;
		if (!botId || seen.has(botId)) return false;
		seen.add(botId);
		return true;
	});
}
