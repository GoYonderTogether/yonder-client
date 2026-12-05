import type { Conversation, ServerEvent } from "@yonder/protocol";
import { locate } from "@yonder/ui-shell";
import { useEffect, useEffectEvent } from "react";
import { PEOPLE_CONTACTS_PATH, PEOPLE_PATH } from "./conversation-path.ts";
import type { useDetailTabs } from "./use-detail-tabs.ts";
import type { usePageNavigation } from "./use-page-navigation.ts";
import { MAIN_BOT_PATH } from "./use-phone-tabs.ts";

/** A conversation that goes away (deleted, left, a contact removed) takes its open pages with it. */
export function useConversationRemoval({
	layers,
	navigation,
	pathname,
	meOpen,
	desktop,
	contactConversation,
	realtime,
}: {
	layers: ReturnType<typeof useDetailTabs>;
	navigation: ReturnType<typeof usePageNavigation>;
	pathname: string;
	meOpen: boolean;
	desktop: boolean;
	contactConversation: Conversation | undefined;
	realtime: { subscribeEvents: (listener: (event: ServerEvent) => void) => () => void };
}) {
	const removed = (conversationId: string | undefined) => {
		if (!conversationId) return false;
		layers.removeConversation(conversationId);
		const current = navigation.current();
		const open = locate(current);
		const inContacts = !meOpen && current === pathname && contactConversation?.id === conversationId;
		if (inContacts) (desktop ? navigation.replace : navigation.back)(PEOPLE_CONTACTS_PATH);
		if (open?.tab === "people" && open.detail.includes(conversationId)) navigation.back(PEOPLE_PATH);
		if (open?.tab === "ai" && open.detail.includes(conversationId)) navigation.back(MAIN_BOT_PATH);
		return inContacts;
	};
	const handle = useEffectEvent((event: ServerEvent) => {
		if (event.type === "conversation.removed") removed(event.conversationId);
		if (
			event.type === "member.removed" &&
			contactConversation?.members.some((peer) => peer.memberId === event.memberId)
		)
			removed(contactConversation.id);
	});
	useEffect(() => realtime.subscribeEvents((event) => handle(event)), [realtime]);
	return removed;
}
