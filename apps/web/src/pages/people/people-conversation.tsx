import { conversationPeer } from "@yonder/chat-model";
import { Button, Segmented } from "@yonder/ui-components";
import { useBot, useContacts, useConversations, usePerson } from "@yonder/ui-data";
import { UserPlus } from "lucide-react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { ConversationPage } from "../messages-page.tsx";
import { peoplePair } from "./people-model.ts";

type PageProps = ComponentProps<typeof ConversationPage>;

/**
 * A 「人」 conversation. Where the person and their Bot share a row, the two chats are one
 * conversation page with a 「TA | TA 的 AI」 switch; a stranger gets a 「加好友」 action that
 * opens their card.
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
	const bot = useBot();
	const contacts = useContacts();
	const conversations = useConversations();
	const ctx = { personId: person?.id, bot, contacts: contacts.data?.items };
	const pair = peoplePair(conversations.data?.items, ctx, page.conversationId);
	const current = conversations.data?.items.find((item) => item.id === page.conversationId);
	const peer = current && current.kind === "direct" ? conversationPeer(current, person?.id) : undefined;
	const owner = peer?.kind === "bot" ? peer.botOwner : peer;
	const stranger =
		owner?.handle &&
		peer &&
		peer.memberId !== person?.id &&
		!contacts.data?.items.some((member) => member.kind === "person" && member.handle === owner.handle);
	const ownerName = pair ? conversationPeer(pair.person, person?.id)?.displayName : (owner?.displayName ?? "");
	const header =
		pair || stranger ? (
			<div className="flex items-center justify-center gap-[var(--spacing-3)] px-[var(--spacing-3)] pb-[var(--spacing-2)]">
				{pair ? (
					<Segmented
						aria-label={t("people.pair")}
						options={[
							{ value: pair.person.id, label: t("people.pairPerson") },
							{ value: pair.bot.id, label: t("people.pairBot") },
						]}
						value={page.conversationId ?? pair.person.id}
						onChange={onSwitch}
					/>
				) : null}
				{stranger && owner?.handle ? (
					<Button size="sm" variant="secondary" onClick={() => onAddFriend(owner.handle as string, ownerName ?? "")}>
						<UserPlus size={16} aria-hidden="true" />
						{t("people.addFriend")}
					</Button>
				) : null}
			</div>
		) : undefined;
	return <ConversationPage {...page} pair={header} />;
}
