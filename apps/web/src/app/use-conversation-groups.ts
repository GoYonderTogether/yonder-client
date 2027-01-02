import {
	aiBotChoices,
	aiConversations,
	aiUnread,
	type ChatKind,
	type ConversationGroupContext,
	classifyConversation,
	type PeopleRow,
	pairInRows,
	peopleRows,
	peopleUnread,
	type UnreadMark,
} from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { useBot, useContacts, useConversations, usePerson } from "@yonder/ui-data";
import { useMemo } from "react";

import { isVisiblePeopleConversation, PEOPLE_ENABLED } from "./conversation-path.ts";

export interface ConversationGroups {
	/** Every conversation the server returned, before any grouping. */
	items: Conversation[] | undefined;
	ownerLookupFailed: boolean;
	ctx: ConversationGroupContext;
	/** The AI page: the main Bot's chat, the other own Bots' chats, and incoming visits. */
	main: Conversation | undefined;
	others: Conversation[];
	visits: Conversation[];
	/** One switcher entry per owned Bot, starting with the primary Bot. */
	own: Conversation[];
	/** The People page's rows, a person and their Bot sharing one. */
	peopleRows: PeopleRow[];
	/** The person's chat and Bot chat that share a row with this conversation, if it has a pair. */
	pairOf: (conversationId: string | null | undefined) => { person: Conversation; bot: Conversation } | null;
	classify: (conversation: Conversation) => ChatKind;
	unread: { ai: UnreadMark; people: UnreadMark };
}

/**
 * Where each conversation lives, derived once from the person, their Bot, their contacts and the
 * conversation list. Every surface that lists Bots or people reads this instead of re-deriving it.
 */
export function useConversationGroups(): ConversationGroups {
	const person = usePerson();
	const bot = useBot();
	const contacts = useContacts();
	const conversations = useConversations();
	const items = conversations.data?.items;
	const contactItems = contacts.data?.items;
	const ownerLookupFailed = contacts.isError || contacts.isPaused || conversations.isError || conversations.isPaused;
	const personId = person?.id;
	return useMemo(() => {
		const ctx: ConversationGroupContext = { personId, bot, contacts: contactItems };
		const { main, others, visits } = aiConversations(items, ctx);
		const people = PEOPLE_ENABLED ? items?.filter((item) => isVisiblePeopleConversation(item, personId)) : items;
		const rows = peopleRows(people, ctx);
		return {
			items,
			ownerLookupFailed,
			ctx,
			main,
			others,
			visits,
			own: aiBotChoices({ main, others }, ctx),
			peopleRows: rows,
			pairOf: (conversationId) => pairInRows(rows, conversationId),
			classify: (conversation) => classifyConversation(conversation, ctx),
			unread: { ai: aiUnread(items, ctx), people: peopleUnread(people, ctx) },
		};
	}, [items, contactItems, personId, bot, ownerLookupFailed]);
}
