import { type ConversationGroupContext, classifyConversation } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";

import { PEOPLE_ENABLED } from "@yonder/ui-shell";

export { PEOPLE_ENABLED };

export const AI_PATH = "/ai";
export const PEOPLE_PATH = "/people";
export const PEOPLE_CONTACTS_PATH = "/people/contacts";

export function isPeopleConversation(chat: Conversation) {
	return (
		!chat.closedReason &&
		!chat.isPrimary &&
		!chat.visit &&
		(chat.kind === "direct" ? chat.members.length === 2 : chat.kind === "group" && chat.members.length > 0) &&
		chat.members.every((m) => m.kind === "person")
	);
}

// A message to an existing group with a Bot may wake it, even without a mention.
// Keep history visibility separate from send and forward eligibility.
export function isMixedGroup(chat: Conversation, personId: string | undefined) {
	return (
		chat.kind === "group" &&
		!chat.closedReason &&
		!chat.isPrimary &&
		!chat.visit &&
		Boolean(personId) &&
		chat.members.some((m) => m.kind === "person" && m.memberId === personId) &&
		chat.members.some((m) => m.kind === "bot")
	);
}

export function isVisiblePeopleConversation(chat: Conversation, personId: string | undefined) {
	return isPeopleConversation(chat) || isMixedGroup(chat, personId);
}

export function peopleChatPath(id: string, fromContacts = false) {
	const root = fromContacts ? `${PEOPLE_CONTACTS_PATH}/chat` : PEOPLE_PATH;
	return `${root}/${encodeURIComponent(id)}`;
}

/** Both list segments share one chat view, but each owns its own detail URLs. */
export function peopleChatId(detail: readonly string[]) {
	if (detail[0] === "contacts") return detail.length === 3 && detail[1] === "chat" ? detail[2] : undefined;
	return detail.length === 1 && detail[0] !== "group" && detail[0] !== "add" ? detail[0] : undefined;
}

/** Where a conversation lives: the main Bot at `/ai`, other own Bots under it; People also shows mixed group history. */
export function conversationPath(conversation: Conversation, ctx: ConversationGroupContext): string {
	const id = encodeURIComponent(conversation.id);
	if (PEOPLE_ENABLED && isVisiblePeopleConversation(conversation, ctx.personId)) return peopleChatPath(conversation.id);
	if (conversation.isPrimary) return AI_PATH;
	switch (classifyConversation(conversation, ctx)) {
		case "own-bot":
			return `${AI_PATH}/${id}`;
		default:
			return AI_PATH;
	}
}
