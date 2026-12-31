import { conversationPeer } from "@yonder/chat-model";
import { Avatar, Button, EmptyState, IconButton } from "@yonder/ui-components";
import { useContacts, usePerson } from "@yonder/ui-data";
import { PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { UserPlus } from "lucide-react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { isMixedGroup, isPeopleConversation, PEOPLE_ENABLED } from "../../app/conversation-path.ts";
import { useConversationGroups } from "../../app/use-conversation-groups.ts";
import { ChatSourceContext } from "../chat-source-context.tsx";
import { conversationTitle } from "../conversation-presentation.tsx";
import { ConversationPage } from "../messages-page.tsx";

type PageProps = ComponentProps<typeof ConversationPage>;

/**
 * A 「人」 conversation. A person and their Bot share one row but are two chats: the top bar names
 * the person on both, the Bot half adds a 「{Bot} · AI」 line, and one avatar button before the
 * settings button moves to the other half. A stranger's Bot has the same title and caption, and a
 * 「加好友」 action that opens the owner's card instead of the toggle.
 */
export function PeopleConversation({
	onContacts,
	onCreateHumanGroup,
	onSwitch,
	onAddFriend,
	onAddContact,
	...page
}: PageProps & {
	onContacts?: () => void;
	onCreateHumanGroup?: () => void;
	/** Moves to the other half of the pair without adding a history entry. */
	onSwitch: (conversationId: string) => void;
	onAddContact?: () => void;
	onAddFriend: (handle: string, title: string) => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const person = usePerson();
	const contacts = useContacts();
	const { items, pairOf, peopleRows } = useConversationGroups();
	const pair = pairOf(page.conversationId);
	const current = items?.find((item) => item.id === page.conversationId);
	if (PEOPLE_ENABLED && current && isMixedGroup(current, person?.id)) {
		return (
			<PageFrame
				title={conversationTitle(current, person?.id)}
				width="full"
				afterTopBar={
					<div className="flex flex-wrap items-center gap-x-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-2)]">
						<p className="text-caption text-[var(--color-text-secondary)]">{t("people.mixedHistory")}</p>
						{onCreateHumanGroup && (
							<Button size="sm" variant="link" className="shrink-0 whitespace-nowrap" onClick={onCreateHumanGroup}>
								{t("people.newHumanGroup")}
							</Button>
						)}
					</div>
				}
			>
				<GroupHistory conversationId={current.id} personId={person?.id} />
			</PageFrame>
		);
	}
	if (PEOPLE_ENABLED && current && isPeopleConversation(current)) {
		return (
			<ConversationPage
				{...page}
				header={{
					caption: t(current.kind === "group" ? "people.groupRead" : "people.directRead"),
				}}
			/>
		);
	}
	if (PEOPLE_ENABLED && page.conversationId)
		return (
			<PageFrame>
				<EmptyState title={t(items ? "friendRequests.chatUnavailable" : "app.loading")} />
			</PageFrame>
		);
	const peer = current && current.kind === "direct" ? conversationPeer(current, person?.id) : undefined;
	const owner = peer?.kind === "bot" ? peer.botOwner : peer;
	const stranger =
		owner?.handle &&
		peer &&
		peer.memberId !== person?.id &&
		!contacts.data?.items.some((member) => member.kind === "person" && member.handle === owner.handle);
	const ownerName = pair ? conversationPeer(pair.person, person?.id)?.displayName : owner?.displayName;
	const botHalf = peer?.kind === "bot";
	const other = pair ? (current?.id === pair.bot.id ? pair.person : pair.bot) : undefined;
	const otherPeer = other ? conversationPeer(other, person?.id) : undefined;
	const toggle =
		other && otherPeer ? (
			<IconButton
				size="sm"
				aria-label={t("people.chatWith", { name: otherPeer.displayName })}
				onClick={() => onSwitch(other.id)}
			>
				<Avatar
					memberId={otherPeer.memberId}
					name={otherPeer.displayName}
					src={otherPeer.avatarUrl}
					color={otherPeer.avatarColor}
					kind={otherPeer.kind}
					size={28}
				/>
			</IconButton>
		) : undefined;
	const addFriend =
		stranger && owner?.handle ? (
			<Button size="sm" variant="secondary" onClick={() => onAddFriend(owner.handle as string, ownerName ?? "")}>
				<UserPlus size={ICON_SIZE.sm} className="icon-scaled shrink-0" aria-hidden="true" />
				{t("people.addFriend")}
			</Button>
		) : undefined;
	if (!page.conversationId && mode === "wide" && items) {
		const hasFriends = contacts.data?.items.some((member) => member.kind === "person");
		const start = hasFriends ? onContacts : onAddContact;
		return (
			<PageFrame>
				<div className="flex flex-1 items-center justify-center">
					<EmptyState
						title={t(peopleRows.length ? "people.selectChat" : "people.empty")}
						action={
							!peopleRows.length &&
							contacts.data &&
							start && (
								<Button variant="primary" onClick={start}>
									{t(hasFriends ? "chatActions.contacts" : "chatActions.addContact")}
								</Button>
							)
						}
					/>
				</div>
			</PageFrame>
		);
	}
	return (
		<ConversationPage
			{...page}
			header={{
				...(botHalf && ownerName
					? { title: ownerName, caption: t("people.botCaption", { name: peer.displayName }) }
					: {}),
				trailing: toggle ?? addFriend,
			}}
		/>
	);
}

function GroupHistory({ conversationId, personId }: { conversationId: string; personId: string | undefined }) {
	const { state } = useLocation();
	const target = state?.notification;
	const messageId =
		target?.conversationId === conversationId && target.recipientMemberId === personId
			? target.messageId
			: state?.statusMessageId;
	return <ChatSourceContext conversationId={conversationId} messageId={messageId} />;
}
