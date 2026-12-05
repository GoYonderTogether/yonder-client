import { conversationPeer } from "@yonder/chat-model";
import { Button, Segmented } from "@yonder/ui-components";
import { useContacts, usePerson } from "@yonder/ui-data";
import { UserPlus } from "lucide-react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { useConversationGroups } from "../../app/use-conversation-groups.ts";
import { ConversationPage } from "../messages-page.tsx";

type PageProps = ComponentProps<typeof ConversationPage>;

/**
 * A 「人」 conversation. Where the person and their Bot share a row, the two chats are one
 * conversation page with a switch named after the person and their Bot; the top bar keeps the
 * person's name on both halves. A stranger's Bot gets a 「加好友」 action that opens the owner's card.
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
	const person = usePerson();
	const contacts = useContacts();
	const { items, pairOf } = useConversationGroups();
	const pair = pairOf(page.conversationId);
	const current = items?.find((item) => item.id === page.conversationId);
	const peer = current && current.kind === "direct" ? conversationPeer(current, person?.id) : undefined;
	const owner = peer?.kind === "bot" ? peer.botOwner : peer;
	const stranger =
		owner?.handle &&
		peer &&
		peer.memberId !== person?.id &&
		!contacts.data?.items.some((member) => member.kind === "person" && member.handle === owner.handle);
	const ownerName = pair ? conversationPeer(pair.person, person?.id)?.displayName : (owner?.displayName ?? "");
	const botName = peer?.kind === "bot" ? peer.displayName : undefined;
	const segments = pair
		? [
				{ value: pair.person.id, label: ownerName ?? "" },
				{ value: pair.bot.id, label: conversationPeer(pair.bot, person?.id)?.displayName ?? "" },
			]
		: stranger && botName
			? [{ value: current?.id ?? "", label: botName }]
			: [];
	const below =
		segments.length > 0 ? (
			<div className="flex items-center justify-center px-[var(--spacing-3)] pb-[var(--spacing-2)]">
				<Segmented
					aria-label={t("people.pair")}
					options={segments}
					value={page.conversationId ?? segments[0]?.value ?? ""}
					onChange={onSwitch}
				/>
			</div>
		) : undefined;
	const addFriend =
		stranger && owner?.handle ? (
			<Button size="sm" variant="secondary" onClick={() => onAddFriend(owner.handle as string, ownerName ?? "")}>
				<UserPlus size={16} aria-hidden="true" />
				{t("people.addFriend")}
			</Button>
		) : undefined;
	return (
		<ConversationPage
			{...page}
			header={{ title: peer?.kind === "bot" ? ownerName || undefined : undefined, below, trailing: addFriend }}
		/>
	);
}
