import { conversationDisplayTitle, conversationPeer, visitAvatarOverlay } from "@yonder/chat-model";
import { GroupAvatar } from "@yonder/feature-members";
import type { Conversation } from "@yonder/protocol";
import { Avatar } from "@yonder/ui-components";
import { MAIN_CONVERSATION } from "@yonder/ui-shell";
import { Bell, Inbox } from "lucide-react";

export { conversationPeer };

export function primaryConversation(items: Conversation[] | undefined, botId: string | undefined) {
	return (
		items?.find((item) => item.isPrimary) ??
		items?.find(
			(item) => !item.visit && item.kind === "direct" && item.members.some((member) => member.memberId === botId),
		)
	);
}

export type MessageListUnread = { count: number; dot: boolean };

/**
 * The 「消息」 entry's red mark (SPEC 4). `count` sums unread of normal conversations only: muted ones,
 * the visit folder (`visit.role === "host"`) and, on a phone, the main Bot (it has its own tab) stay out.
 * `dot` is set when the count is 0 but a muted conversation still has unread messages.
 */
export function messageListUnread(
	items: Conversation[] | undefined,
	primaryId: string | undefined,
	phone: boolean,
): MessageListUnread {
	let count = 0;
	let mutedUnread = false;
	for (const item of items ?? []) {
		if (item.hiddenFromMessages || item.visit?.role === "host" || (phone && item.id === primaryId)) continue;
		const unread = item.unreadCount ?? 0;
		if (item.muted) mutedUnread ||= unread > 0;
		else count += unread;
	}
	return { count, dot: count === 0 && mutedUnread };
}

export function selectedConversation(
	items: Conversation[] | undefined,
	selection: string | null,
	botId: string | undefined,
	incomingOnly = false,
) {
	if (incomingOnly) return items?.find((item) => item.id === selection && item.visit?.role === "host");
	return selection && selection !== MAIN_CONVERSATION
		? items?.find((item) => item.id === selection)
		: primaryConversation(items, botId);
}

export function conversationTitle(conversation: Conversation, personId: string | undefined) {
	return (
		conversationDisplayTitle(conversation) ??
		(conversation.kind === "group"
			? conversation.members
					.filter((member) => member.memberId !== personId)
					.map((member) => member.displayName)
					.join("、")
			: conversationPeer(conversation, personId)?.displayName) ??
		""
	);
}

export function ConversationAvatar({
	conversation,
	personId,
}: {
	conversation: Conversation | "inbox";
	personId?: string | undefined;
}) {
	const peer = conversation === "inbox" ? undefined : conversationPeer(conversation, personId);
	const overlay = conversation === "inbox" ? undefined : visitAvatarOverlay(conversation, personId);
	const NoticeIcon = conversation === "inbox" ? Inbox : conversation.kind === "system" ? Bell : null;
	return (
		<span
			data-conversation-avatar-slot
			aria-hidden="true"
			className="relative grid size-[var(--spacing-10)] shrink-0 place-items-center"
		>
			{NoticeIcon ? (
				<span className="grid size-full place-items-center rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
					<NoticeIcon size={24} />
				</span>
			) : conversation !== "inbox" && conversation.kind === "group" ? (
				<GroupAvatar members={conversation.members} />
			) : (
				<Avatar
					name={peer?.displayName ?? ""}
					src={peer?.avatarUrl}
					color={peer?.avatarColor}
					kind={peer?.kind}
					size={40}
				/>
			)}
			{overlay ? (
				<span
					data-visit-avatar-overlay
					className="absolute -bottom-[var(--spacing-hair)] -end-[var(--spacing-hair)] flex rounded-[var(--radius-full)] bg-[var(--color-bg-page)] p-[var(--spacing-hair)]"
				>
					<Avatar
						name={overlay.displayName}
						src={overlay.avatarUrl}
						color={overlay.avatarColor}
						kind={overlay.kind}
						size={16}
					/>
				</span>
			) : null}
		</span>
	);
}
