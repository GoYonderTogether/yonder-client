import type { Conversation, ItemDetail, Message } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";

export type ItemFocus = { id: string; item: ItemDetail | undefined; failed: boolean; retry: () => void };
export type FocusedChat = ItemFocus & {
	messages: CachedMessage[];
	anchor: Message | undefined;
	legacyNotice?: boolean;
	context?: { messages: CachedMessage[]; hasEarlier: boolean; loadEarlier?: () => void; loading: boolean };
};

// Older tasks may have only system notices. These can explain a result but can never receive a reply.
export function hasLegacyTaskNotice(item: ItemDetail, history: readonly CachedMessage[]) {
	if (item.source !== "subtask" || !item.relatedMessages?.length) return false;
	return item.relatedMessages.every(
		(message) =>
			message.type === "task_notice" &&
			message.taskNotice?.id === item.id &&
			!message.recalled &&
			!history.some((current) => current.id === message.id && current.recalled),
	);
}

// A message can belong to multiple items. Only follow explicit links, never adjacent turns,
// a common keyword, a time range, or the whole conversation where the work was dispatched.
export function relatedMessages(item: ItemDetail, history: readonly CachedMessage[]): CachedMessage[] {
	const linked = new Map<string, CachedMessage>(item.relatedMessages?.map((message) => [message.id, message]));
	const ids = new Set(linked.keys());
	for (const message of history) {
		if (message.recalled) continue;
		if (message.meeting?.id === item.id || message.taskSession?.id === item.id) ids.add(message.id);
		if (message.run?.activity?.some(({ ref }) => ref?.kind === "item" && ref.id === item.id)) {
			ids.add(message.id);
			if (message.run.userMessageId) ids.add(message.run.userMessageId);
		}
	}
	for (const message of history) {
		if (
			!ids.has(message.id) &&
			!(message.replyToId && ids.has(message.replyToId)) &&
			!(message.run?.userMessageId && ids.has(message.run.userMessageId))
		)
			continue;
		ids.add(message.id);
		linked.set(message.id, message);
	}
	return [...linked.values()]
		.filter(
			(message) =>
				!message.recalled &&
				message.type === "text" &&
				(message.body?.trim() ||
					message.attachments.length ||
					message.voice ||
					message.questionCard ||
					message.options?.length ||
					message.connectorRequestId ||
					message.cardId),
		)
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export function focusAnchor(item: ItemDetail, conversation: Conversation, messages: readonly Message[]) {
	if (
		item.archived ||
		conversation.kind !== "direct" ||
		conversation.visit ||
		conversation.closedReason ||
		!conversation.members.some((member) => member.kind === "bot" && member.memberId === item.botMemberId)
	)
		return;
	return messages.findLast(
		(message) =>
			message.conversationId === conversation.id &&
			!message.recalled &&
			!message.streaming &&
			!message.id.startsWith("temp_") &&
			message.type === "text" &&
			message.body?.trim(),
	);
}

// A missing assistant can cause the server to return the primary Bot. A task must
// never inherit that Bot or, for recordings and visits, its original source chat.
export function isItemSession(item: ItemDetail, conversation: Conversation) {
	return (
		conversation.kind === "direct" &&
		!conversation.isPrimary &&
		!conversation.visit &&
		(item.source === "conversation"
			? conversation.id === item.id && item.conversationId === item.id
			: conversation.id !== item.conversationId) &&
		conversation.members.some((member) => member.kind === "bot" && member.memberId === item.botMemberId)
	);
}

export function focusInChat(item: Pick<ItemDetail, "source">) {
	return item.source === "subtask" || item.source === "schedule_run";
}
