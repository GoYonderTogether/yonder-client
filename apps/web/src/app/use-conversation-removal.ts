import type { ServerEvent } from "@yonder/protocol";
import { locate } from "@yonder/ui-shell";
import { useEffect, useEffectEvent } from "react";
import { PEOPLE_CONTACTS_PATH, PEOPLE_PATH, peopleChatId } from "./conversation-path.ts";
import type { useDetailTabs } from "./use-detail-tabs.ts";
import type { usePageNavigation } from "./use-page-navigation.ts";
import { MAIN_BOT_PATH } from "./use-phone-tabs.ts";

export function useConversationRemoval(
	layers: ReturnType<typeof useDetailTabs>,
	navigation: ReturnType<typeof usePageNavigation>,
	realtime: { subscribeEvents: (listener: (event: ServerEvent) => void) => () => void },
) {
	const removed = (conversationId: string | undefined) => {
		if (!conversationId) return;
		layers.removeConversation(conversationId);
		const open = locate(navigation.current());
		if (open?.tab === "people" && peopleChatId(open.detail) === conversationId)
			navigation.back(open.detail[0] === "contacts" ? PEOPLE_CONTACTS_PATH : PEOPLE_PATH);
		if (open?.tab === "ai" && open.detail.includes(conversationId)) navigation.back(MAIN_BOT_PATH);
	};
	const handle = useEffectEvent((event: ServerEvent) => {
		if (event.type === "conversation.removed") removed(event.conversationId);
	});
	useEffect(() => realtime.subscribeEvents((event) => handle(event)), [realtime]);
	return removed;
}
