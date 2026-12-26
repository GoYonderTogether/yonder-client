import { type ConversationGroupContext, classifyConversation } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";

import { PEOPLE_ENABLED } from "@yonder/ui-shell";

export { PEOPLE_ENABLED };

export const AI_PATH = "/ai";
export const PEOPLE_PATH = "/people";
export const PEOPLE_CONTACTS_PATH = "/people/contacts";

export function isPeopleConversation(chat: Conversation) {
	return (
		!chat.isPrimary &&
		!chat.visit &&
		(chat.kind === "direct" ? chat.members.length === 2 : chat.kind === "group" && chat.members.length > 0) &&
		chat.members.every((m) => m.kind === "person")
	);
}

export function peopleChatPath(id: string) {
	return `${PEOPLE_PATH}/${encodeURIComponent(id)}`;
}

/** Where a conversation lives: the main Bot at `/ai`, other own Bots under it; only human conversations open in People. */
export function conversationPath(conversation: Conversation, ctx: ConversationGroupContext): string {
	const id = encodeURIComponent(conversation.id);
	if (PEOPLE_ENABLED && isPeopleConversation(conversation)) return peopleChatPath(conversation.id);
	if (conversation.isPrimary) return AI_PATH;
	switch (classifyConversation(conversation, ctx)) {
		case "own-bot":
			return `${AI_PATH}/${id}`;
		default:
			return AI_PATH;
	}
}
