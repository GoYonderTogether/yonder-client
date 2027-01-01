import { conversationPeer, type PeopleRow } from "@yonder/chat-model";
import { Button, ConversationList, EmptyState, LoadingRow, SearchInput, Segmented } from "@yonder/ui-components";
import { useContacts, useConversations, useFriendRequests, usePerson } from "@yonder/ui-data";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useConversationGroups } from "../../app/use-conversation-groups.ts";
import { ChatMenu } from "../chat-actions/chat-menu.tsx";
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
 * 「联系人」: people and groups in one list.
 * The header switches between those chats and the contacts; the owner's own Bots are not here.
 */
export function PeopleList({
	segment,
	onSegmentChange,
	current,
	acceptImageDrop,
	onOpen,
	onAction,
	contacts,
}: {
	segment: PeopleSegment;
	onSegmentChange: (segment: PeopleSegment) => void;
	current: string | null;
	acceptImageDrop: boolean;
	onOpen: (id: string, drop?: EntryDrop) => void;
	onAction: (action: "addContact" | "createGroup") => void;
	/** The contacts segment's content. */
	contacts: ReactNode;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const pending = pendingRequestCount(useFriendRequests().data?.items, usePerson()?.id);
	return (
		<ListFrame
			edgeFade
			scrollKey={segment}
			fullWidthOnPhone
			action={
				<ChatMenu
					mobile={mode === "mobile"}
					contactOnly
					onSelect={(action) => {
						if (action === "addContact" || action === "createGroup") onAction(action);
					}}
				/>
			}
			title={
				<Segmented
					size="page"
					aria-label={t("nav.people")}
					options={[
						{ value: "chats", label: t("people.chats") },
						{
							value: "contacts",
							label: t("people.directory"),
							badge: pending > 0 ? <UnreadBadge count={pending} /> : null,
						},
					]}
					value={segment}
					onChange={(value) => onSegmentChange(value === "contacts" ? "contacts" : "chats")}
				/>
			}
		>
			<div className={mode === "mobile" ? undefined : "px-[var(--spacing-2)]"}>
				{segment === "contacts" ? (
					contacts
				) : (
					<PeopleChats
						current={current}
						acceptImageDrop={acceptImageDrop}
						onOpen={onOpen}
						onAdd={() => onAction("addContact")}
						onContacts={() => onSegmentChange("contacts")}
					/>
				)}
			</div>
		</ListFrame>
	);
}

function PeopleChats({
	current,
	acceptImageDrop,
	onOpen,
	onAdd,
	onContacts,
}: {
	onAdd: () => void;
	onContacts: () => void;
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
	const { entry, dialog } = useConversationEntries({
		swipeActions: mode === "mobile",
		current,
		contacts: contacts.data?.items,
		acceptImageDrop,
		onOpen: (conversation, drop) => onOpen(conversation.id, drop),
	});
	if (conversations.isSuccess && !rows.length) {
		if (mode === "wide") return null;
		const showContacts = contacts.data?.items.some((member) => member.kind === "person");
		const action = contacts.data ? (
			<Button variant="primary" onClick={showContacts ? onContacts : onAdd}>
				{t(showContacts ? "people.directory" : "chatActions.addContact")}
			</Button>
		) : null;
		return <EmptyState title={t("people.empty")} action={action} />;
	}
	return (
		<>
			{rows.length > 0 ? (
				<div className={mode === "mobile" ? "px-[var(--spacing-3)] py-[var(--spacing-2)]" : "py-[var(--spacing-2)]"}>
					<SearchInput
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={t("people.search")}
					/>
				</div>
			) : null}
			{conversations.isError ? (
				<Button variant="link" onClick={() => void conversations.refetch()}>
					{t("app.retry")}
				</Button>
			) : null}
			<ConversationList label={t("people.chats")} fullWidth>
				{shown.map((row) => entry(row.chat, row.pair ?? undefined, row.kind === "foreign-bot"))}
				{conversations.isLoading ? <LoadingRow as="li" label={t("app.loading")} /> : null}
				{conversations.isSuccess && shown.length === 0 ? (
					<EmptyState as="li" variant="inline" title={t("people.noMatch")} />
				) : null}
			</ConversationList>
			{dialog}
		</>
	);
}
