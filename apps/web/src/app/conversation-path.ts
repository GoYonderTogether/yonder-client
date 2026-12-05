import { type ConversationGroupContext, classifyConversation } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { BOT_VISITS_PATH } from "@yonder/ui-shell";

export const AI_PATH = "/ai";
export const PEOPLE_PATH = "/people";
export const PEOPLE_CONTACTS_PATH = "/people/contacts";

/** Where a conversation lives: the main Bot at `/ai`, other own Bots and visits under it, the rest in People. */
export function conversationPath(conversation: Conversation, ctx: ConversationGroupContext): string {
	const id = encodeURIComponent(conversation.id);
	if (conversation.isPrimary) return AI_PATH;
	switch (classifyConversation(conversation, ctx)) {
		case "own-bot":
			return `${AI_PATH}/${id}`;
		case "visit":
			return `${BOT_VISITS_PATH}/${id}`;
		default:
			return `${PEOPLE_PATH}/${id}`;
	}
}
