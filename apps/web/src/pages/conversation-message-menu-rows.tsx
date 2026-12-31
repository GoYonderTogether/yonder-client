import { conversationPeer, ownedBotFor } from "@yonder/chat-model";
import type { Conversation, Member } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";
import { copyText } from "../lib/clipboard.ts";
import { MessageActionIcon } from "./message-action-icon.tsx";
import { type MessageMenuItem, mentionMenuItem, pauseReplyMenuItem } from "./message-menu.tsx";
import type { Topic } from "./message-topics.ts";

export type MessageActions = {
	record?: (message: CachedMessage) => void;
	forward: (message: CachedMessage) => void;
	feedback: (message: CachedMessage, value: "up" | "down" | null) => void;
	recall: (message: CachedMessage) => void;
	delete: (message: CachedMessage) => void;
};

export function isOwnedBotChat(
	conversation: Conversation,
	person: Member | undefined,
	bot: Member | undefined,
	contacts: readonly Member[] | undefined,
) {
	if (!person || conversation.kind !== "direct" || conversation.visit) return false;
	const peer = conversationPeer(conversation, person.id);
	return Boolean(
		peer?.kind === "bot" &&
			(peer.botOwner?.handle === (person.cardRef ?? person.handle) ||
				ownedBotFor(peer.memberId, person.id, bot, contacts)),
	);
}

export function messageHasMenu(message: CachedMessage) {
	return (
		message.type === "text" &&
		!message.recalled &&
		!message.streaming &&
		!message.pending &&
		!message.questionCard &&
		!message.options?.length &&
		!message.sendFailed &&
		message.run?.status !== "failed" &&
		!message.scheduleNotice &&
		!message.burstNotice
	);
}

export function messageCanSelect(message: CachedMessage) {
	return (
		messageHasMenu(message) &&
		!message.recordingSync &&
		(Boolean(message.body?.trim()) || Boolean(message.attachments?.length) || Boolean(message.memberCard)) &&
		!message.meeting &&
		!message.taskSession
	);
}

export function messageCanForward(message: CachedMessage) {
	return (
		messageCanSelect(message) &&
		!message.outwardDraft &&
		!message.cardId &&
		!message.connectorRequestId &&
		!message.outwardRequest &&
		!message.channelAttemptId &&
		!message.friendRequestId &&
		!message.connectorIntake
	);
}

export function messageCanShowInChat(message: CachedMessage, conversation: Conversation) {
	return (
		message.conversationId === conversation.id &&
		message.type === "text" &&
		!message.recalled &&
		!message.pending &&
		!message.sendFailed &&
		!message.id.startsWith("temp_")
	);
}

export function messageMenuRows(
	message: CachedMessage,
	t: (key: string) => string,
	{
		conversation,
		personId,
		ownedBotChat,
		mention,
		onCopied,
		onStop,
		onQuote,
		onShowInChat,
		onOpenItem,
		topics,
		actions,
		now = Date.now(),
	}: {
		conversation: Conversation;
		personId: string | undefined;
		ownedBotChat: boolean;
		mention?: (() => void) | undefined;
		onCopied: (ok: boolean) => void;
		onStop?: (() => void) | undefined;
		onQuote?: (() => void) | undefined;
		onOpenItem?: ((id: string) => void) | undefined;
		topics?: readonly Topic[];
		onShowInChat?: ((id: string) => void) | undefined;
		actions?: MessageActions | undefined;
		now?: number;
	},
): MessageMenuItem[] {
	if (conversation.kind === "system") return [];
	const rows = onStop ? [pauseReplyMenuItem(t("botStatus.pauseReply"), onStop)] : [];
	if (onShowInChat && messageCanShowInChat(message, conversation)) {
		rows.push({
			id: "viewInChat",
			label: t("tasks.viewInChat"),
			icon: <MessageActionIcon name="open" />,
			run: () => onShowInChat(message.id),
		});
	}
	if (!messageHasMenu(message)) return rows;
	if (ownedBotChat && onOpenItem && topics && !message.meeting && !message.taskSession) {
		const view = t("tasks.viewItem");
		for (const [index, { id, title }] of topics.entries()) {
			rows.push({
				id: "viewItem",
				key: `viewItem:${id}`,
				label: topics.length === 1 ? view : `${view} ${index + 1} · ${title}`,
				icon: <MessageActionIcon name="open" />,
				run: () => onOpenItem(id),
			});
		}
	}
	const body = message.body;
	if (body?.trim())
		rows.push({
			id: "copy",
			label: t("app.copy"),
			icon: <MessageActionIcon name="copy" />,
			run: () => void copyText(body).then(onCopied),
		});
	if (onQuote)
		rows.push({ id: "quote", label: t("chat.replyToMessage"), icon: <MessageActionIcon name="quote" />, run: onQuote });
	if (actions && messageCanForward(message))
		rows.push({
			id: "forward",
			label: t("chat.forward"),
			icon: <MessageActionIcon name="forward" />,
			run: () => actions.forward(message),
		});
	if (actions?.record && ownedBotChat && (message.meeting || (messageCanForward(message) && !message.memberCard)))
		rows.push({
			id: "record",
			label: t("records.save"),
			icon: <MessageActionIcon name="record" />,
			run: () => actions.record?.(message),
		});
	if (mention) rows.push(mentionMenuItem(t("chat.mentionTa"), mention));
	if (!actions || !personId) return rows;
	if (message.senderKind === "bot")
		rows.push(
			{
				id: "like",
				label: t(message.feedback === "up" ? "chat.cancelLike" : "chat.like"),
				icon: (
					<MessageActionIcon
						name="like"
						className={message.feedback === "up" ? "fill-current text-[var(--color-accent)]" : ""}
					/>
				),
				run: () => actions.feedback(message, message.feedback === "up" ? null : "up"),
			},
			{
				id: "dislike",
				label: t(message.feedback === "down" ? "chat.cancelDislike" : "chat.dislike"),
				icon: (
					<MessageActionIcon
						name="dislike"
						className={message.feedback === "down" ? "fill-current text-[var(--color-accent)]" : ""}
					/>
				),
				run: () => actions.feedback(message, message.feedback === "down" ? null : "down"),
			},
		);
	const humanChat = conversation.kind === "group" || conversationPeer(conversation, personId)?.kind === "person";
	const owner = conversation.kind === "group" && conversation.ownerId === personId;
	const ownRecentMessage = message.senderId === personId && now - Date.parse(message.createdAt) < 5 * 60_000;
	if (!conversation.visit && humanChat && (owner || ownRecentMessage))
		rows.push({
			id: "recall",
			label: t("chat.recall"),
			icon: <MessageActionIcon name="recall" />,
			run: () => actions.recall(message),
		});
	rows.push({
		id: "delete",
		label: t(ownedBotChat ? "chat.deleteMessage" : "chat.deleteMessageForMe"),
		icon: <MessageActionIcon name="delete" />,
		run: () => actions.delete(message),
	});
	return rows;
}
