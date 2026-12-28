import { conversationDisplayTitle, conversationPeer, visitAvatarOverlay } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { Avatar } from "@yonder/ui-components";
import { MAIN_CONVERSATION } from "@yonder/ui-shell";
import { Bell, Inbox } from "lucide-react";
import { GroupAvatar } from "../features/members/index.ts";

export { conversationPeer };

export function primaryConversation(items: Conversation[] | undefined, botId: string | undefined) {
	return (
		items?.find((item) => item.isPrimary) ??
		items?.find(
			(item) => !item.visit && item.kind === "direct" && item.members.some((member) => member.memberId === botId),
		)
	);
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
	pair,
	ownerOfBot = false,
}: {
	conversation: Conversation | "inbox";
	personId?: string | undefined;
	/** The person's Bot chat sharing this row: its Bot is the corner badge. */
	pair?: Conversation | undefined;
	/** A stranger's Bot chat: the Bot's owner is the face and the Bot is the corner badge. */
	ownerOfBot?: boolean;
}) {
	const botPeer = conversation === "inbox" ? undefined : conversationPeer(conversation, personId);
	const owner = ownerOfBot && botPeer?.kind === "bot" ? botPeer.botOwner : undefined;
	const peer = owner
		? { displayName: owner.displayName, avatarUrl: owner.avatarUrl, avatarColor: undefined, kind: "person" as const }
		: botPeer;
	const overlay =
		conversation === "inbox"
			? undefined
			: owner
				? botPeer
				: pair
					? conversationPeer(pair, personId)
					: visitAvatarOverlay(conversation, personId);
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
					memberId={owner ? undefined : botPeer?.memberId}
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
