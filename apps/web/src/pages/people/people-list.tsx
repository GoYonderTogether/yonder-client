import { conversationPeer, type PeopleRow } from "@yonder/chat-model";
import { Button, ConversationList, EmptyState, SearchInput, Segmented } from "@yonder/ui-components";
import { useContacts, useConversations, useFriendRequests, usePerson } from "@yonder/ui-data";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useConversationGroups } from "../../app/use-conversation-groups.ts";
import { ChatActions } from "../chat-actions/index.tsx";
import { type EntryDrop, useConversationEntries } from "../conversation-list-actions.tsx";
import { conversationTitle } from "../conversation-presentation.tsx";

import { pendingRequestCount } from "../friend-requests.tsx";
import { UnreadBadge } from "../unread-badge.tsx";

export type PeopleSegment = "chats" | "contacts";

function matches(row: PeopleRow, query: string, personId: string | undefined) {
	const needle = query.trim().toLowerCase();
	if (!needle) return true;
	return [row.chat, row.pair].some(
		(conversation) =>
			conversation &&
			[conversationTitle(conversation, personId), conversationPeer(conversation, personId)?.handle].some((text) =>
				text?.toLowerCase().includes(needle),
			),
	);
}

/**
 * 「人」 (12 第五节): people and groups in one list.
 * The header switches between those chats and the contacts; the owner's own Bots are not here.
 */
export function PeopleList({
	segment,
	onSegmentChange,
	current,
	acceptImageDrop,
	onOpen,
	onCreated,
	onOpenMeetings,
	contacts,
}: {
	segment: PeopleSegment;
	onSegmentChange: (segment: PeopleSegment) => void;
	current: string | null;
	acceptImageDrop: boolean;
	onOpen: (id: string, drop?: EntryDrop) => void;
	/** A conversation made from the 「+」 menu: a group or a direct chat. */
	onCreated: (id: string) => void;
	onOpenMeetings?: (() => void) | undefined;
	/** The contacts segment's content. */
	contacts: ReactNode;
}) {
	const { t } = useTranslation();
	const pending = pendingRequestCount(useFriendRequests().data?.items, usePerson()?.id);
	return (
		<ListFrame
			fullWidthOnPhone={segment === "chats"}
			action={<ChatActions contactOnly onOpen={onCreated} {...(onOpenMeetings ? { onOpenMeetings } : {})} />}
			afterTopBar={
				<Segmented
					size="page"
					aria-label={t("nav.people")}
					options={[
						{ value: "chats", label: t("people.chats") },
						{
							value: "contacts",
							label: (
								<span className="inline-flex items-center gap-[var(--spacing-1)]">
									{t("chatActions.contacts")}
									{pending > 0 ? <UnreadBadge count={pending} /> : null}
								</span>
							),
						},
					]}
					value={segment}
					onChange={(value) => onSegmentChange(value === "contacts" ? "contacts" : "chats")}
				/>
			}
		>
			{segment === "contacts" ? (
				contacts
			) : (
				<PeopleChats current={current} acceptImageDrop={acceptImageDrop} onOpen={onOpen} />
			)}
		</ListFrame>
	);
}

function PeopleChats({
	current,
	acceptImageDrop,
	onOpen,
}: {
	current: string | null;
	acceptImageDrop: boolean;
	onOpen: (id: string, drop?: EntryDrop) => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const person = usePerson();
	const contacts = useContacts();
	const conversations = useConversations();
	const { peopleRows: rows } = useConversationGroups();
	const [query, setQuery] = useState("");
	const shown = rows.filter((row) => matches(row, query, person?.id));
	const { entry, notices, dialog } = useConversationEntries({
		current,
		contacts: contacts.data?.items,
		acceptImageDrop,
		onOpen: (conversation, drop) => onOpen(conversation.id, drop),
	});
	return (
		<>
			<div className="px-[var(--spacing-3)] pb-[var(--spacing-2)]">
				<SearchInput
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					placeholder={t("people.search")}
				/>
			</div>
			{conversations.isError ? (
				<Button variant="link" onClick={() => void conversations.refetch()}>
					{t("app.retry")}
				</Button>
			) : null}
			{notices}
			<ConversationList label={t("nav.people")} fullWidth={mode === "mobile"}>
				{shown.map((row) => entry(row.chat, row.pair ?? undefined, row.kind === "foreign-bot"))}
				{conversations.data && shown.length === 0 ? (
					<EmptyState as="li" variant="inline" title={t(query.trim() ? "people.noMatch" : "people.empty")} />
				) : null}
			</ConversationList>
			{dialog}
		</>
	);
}
