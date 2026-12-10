import { type ConversationGroupContext, classifyConversation } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";

export const AI_PATH = "/ai";
export const PEOPLE_PATH = "/ai";
export const PEOPLE_CONTACTS_PATH = "/ai";

/** Where a conversation lives: the main Bot at `/ai`, other own Bots under it; social chats are retired. */
export function conversationPath(conversation: Conversation, ctx: ConversationGroupContext): string {
	const id = encodeURIComponent(conversation.id);
	if (conversation.isPrimary) return AI_PATH;
	switch (classifyConversation(conversation, ctx)) {
		case "own-bot":
			return `${AI_PATH}/${id}`;
		default:
			return AI_PATH;
	}
}
