import { conversationPeer } from "@yonder/chat-model";
import { Avatar, Button, EmptyState, IconButton } from "@yonder/ui-components";
import { useContacts, usePerson } from "@yonder/ui-data";
import { PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { UserPlus } from "lucide-react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { isPeopleConversation, PEOPLE_ENABLED } from "../../app/conversation-path.ts";
import { useConversationGroups } from "../../app/use-conversation-groups.ts";
import { ConversationPage } from "../messages-page.tsx";

type PageProps = ComponentProps<typeof ConversationPage>;

/**
 * A 「人」 conversation. A person and their Bot share one row but are two chats: the top bar names
 * the person on both, the Bot half adds a 「{Bot} · AI」 line, and one avatar button before the
 * settings button moves to the other half. A stranger's Bot has the same title and caption, and a
 * 「加好友」 action that opens the owner's card instead of the toggle.
 */
export function PeopleConversation({
	onSwitch,
	onAddFriend,
	...page
}: PageProps & {
	/** Moves to the other half of the pair without adding a history entry. */
	onSwitch: (conversationId: string) => void;
	onAddFriend: (handle: string, title: string) => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const person = usePerson();
	const contacts = useContacts();
	const { items, pairOf, peopleRows } = useConversationGroups();
	const pair = pairOf(page.conversationId);
	const current = items?.find((item) => item.id === page.conversationId);
	if (PEOPLE_ENABLED && current && isPeopleConversation(current)) {
		return (
			<ConversationPage
				{...page}
				header={{
					trailing: (
						<span className="max-w-[40vw] text-end text-caption font-normal leading-tight text-[var(--color-text-secondary)]">
							{t(current.kind === "group" ? "people.groupRead" : "people.directRead")}
						</span>
					),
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
		return (
			<PageFrame>
				<div className="flex flex-1 items-center justify-center">
					<EmptyState title={t(peopleRows.length ? "people.selectChat" : "people.empty")} />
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
