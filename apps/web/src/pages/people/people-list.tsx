import { conversationPeer } from "@yonder/chat-model";
import { Button, ConversationList, EmptyState, SearchInput, Segmented } from "@yonder/ui-components";
import { useBot, useContacts, useConversations, usePerson } from "@yonder/ui-data";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChatActions } from "../chat-actions/index.tsx";
import { type EntryDrop, useConversationEntries } from "../conversation-list-actions.tsx";
import { conversationTitle } from "../conversation-presentation.tsx";
import { type PeopleRow, peopleRows } from "./people-model.ts";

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
 * 「人」 (12 第五节): people, groups and notices in one list, a person and their Bot sharing a row.
 * The header switches between those chats and the contacts; the owner's own Bots are not here.
 */
export function PeopleList({
	segment,
	onSegmentChange,
	current,
	acceptImageDrop,
	onOpen,
	onCreated,
	contacts,
}: {
	segment: PeopleSegment;
	onSegmentChange: (segment: PeopleSegment) => void;
	current: string | null;
	acceptImageDrop: boolean;
	onOpen: (id: string, drop?: EntryDrop) => void;
	/** A conversation made from the 「+」 menu: a group or a new Bot. */
	onCreated: (id: string) => void;
	/** The contacts segment's content. */
	contacts: ReactNode;
}) {
	const { t } = useTranslation();
	return (
		<ListFrame
			title={t("nav.people")}
			fullWidthOnPhone={segment === "chats"}
			action={<ChatActions onOpen={onCreated} />}
			center={
				<Segmented
					aria-label={t("nav.people")}
					options={[
						{ value: "chats", label: t("people.chats") },
						{ value: "contacts", label: t("chatActions.contacts") },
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
	const bot = useBot();
	const contacts = useContacts();
	const conversations = useConversations();
	const [query, setQuery] = useState("");
	const rows = useMemo(
		() => peopleRows(conversations.data?.items, { personId: person?.id, bot, contacts: contacts.data?.items }),
		[conversations.data?.items, person?.id, bot, contacts.data?.items],
	);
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
				{shown.map((row) => entry(row.chat, row.pair ?? undefined))}
				{conversations.data && shown.length === 0 ? (
					<EmptyState as="li" variant="inline" title={t(query.trim() ? "people.noMatch" : "people.empty")} />
				) : null}
			</ConversationList>
			{dialog}
		</>
	);
}
