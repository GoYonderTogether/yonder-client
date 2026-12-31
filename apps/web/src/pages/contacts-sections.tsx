import type { Conversation, Member } from "@yonder/protocol";
import { ConversationList, ConversationRow } from "@yonder/ui-components";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isVisiblePeopleConversation, PEOPLE_ENABLED } from "../app/conversation-path.ts";
import { GroupAvatar } from "../features/members/index.ts";

import { conversationTitle } from "./conversation-presentation.tsx";

export interface ContactSections {
	/** Bots the signed-in person created. */
	bots: Member[];
	/** Real people saved as friends. */
	friends: Member[];
	/** Open group chats the person belongs to. */
	groups: Conversation[];
}

export function splitContacts(
	members: readonly Member[] | undefined,
	conversations: readonly Conversation[] | undefined,
	personId: string | undefined,
): ContactSections {
	return {
		bots:
			members?.filter((member) => member.kind === "bot" && member.ownerId !== null && member.ownerId === personId) ??
			[],
		friends: members?.filter((member) => member.kind === "person") ?? [],
		groups:
			conversations?.filter(
				(conversation) =>
					conversation.kind === "group" &&
					!conversation.closedReason &&
					(!PEOPLE_ENABLED || isVisiblePeopleConversation(conversation, personId)),
			) ?? [],
	};
}

/** Plain navigation rows share their gutters and hit targets with the chat list. */
export function ContactSection({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section data-list-group className="min-w-0">
			<h2 className="px-[var(--spacing-3)] py-[var(--spacing-1)] text-caption font-medium text-[var(--color-text-secondary)]">
				{title}
			</h2>
			<ConversationList fullWidth label={title}>
				{children}
			</ConversationList>
		</section>
	);
}

export function GroupRows({
	groups,
	selectedGroupId,
	personId,
	onOpen,
}: {
	groups: readonly Conversation[];
	selectedGroupId?: string | null | undefined;
	personId: string | undefined;
	onOpen: (conversationId: string) => void;
}) {
	const { t } = useTranslation();
	if (groups.length === 0) return null;
	return (
		<ContactSection title={t("chatActions.contactsGroups")}>
			{groups.map((group) => (
				<ConversationRow
					key={group.id}
					selected={group.id === selectedGroupId}
					leading={<GroupAvatar members={group.members} />}
					title={conversationTitle(group, personId)}
					onClick={() => onOpen(group.id)}
				/>
			))}
		</ContactSection>
	);
}
