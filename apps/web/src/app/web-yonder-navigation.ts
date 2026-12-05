import { conversationPeer } from "@yonder/chat-model";
import type { Conversation, Member } from "@yonder/protocol";
import { ownedBots } from "@yonder/ui-data";
import { BOT_VISITS, MAIN_CONVERSATION, type TabId } from "@yonder/ui-shell";
import { isTauri } from "../lib/keychain.ts";

export function usesWebYonder(desktop: boolean) {
	return desktop && !isTauri();
}

/** Keep existing /messages links valid; a people or group chat belongs to the Contacts surface. */
export function webContactChat(
	enabled: boolean,
	tab: TabId,
	selection: string | null,
	items: readonly Conversation[] | undefined,
	personId: string | undefined,
) {
	if (!enabled || tab !== "messages" || !selection || selection === MAIN_CONVERSATION || selection === BOT_VISITS)
		return undefined;
	const chat = items?.find((item) => item.id === selection);
	if (!chat || chat.visit) return undefined;
	return chat.kind !== "direct" || conversationPeer(chat, personId)?.kind === "person" ? chat : undefined;
}

export function webBotRows(
	main: Member | undefined,
	contacts: readonly Member[] | undefined,
	personId: string | undefined,
) {
	const bots = ownedBots(contacts, personId);
	const primary = bots.find((bot) => bot.id === main?.id) ?? main;
	return primary ? [primary, ...bots.filter(({ id }) => id !== primary.id)] : bots;
}

export function botDirectConversation(botId: string, items: readonly Conversation[] | undefined) {
	return items?.find(
		(chat) =>
			chat.kind === "direct" &&
			!chat.visit &&
			!chat.closedReason &&
			chat.members.some((peer) => peer.memberId === botId),
	);
}
