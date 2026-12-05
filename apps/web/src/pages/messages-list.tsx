import type { Conversation, Member } from "@yonder/protocol";
import { Button, ConversationList, ConversationRow, EmptyState, UnreadBadge } from "@yonder/ui-components";
import { useBot, useConversationListActions, useConversations, usePerson } from "@yonder/ui-data";
import { ConfirmDialog, ListFrame, MAIN_CONVERSATION, useShellChrome } from "@yonder/ui-shell";
import { Mail, MailOpen, Pin, PinOff, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChatActions } from "./chat-actions/index.tsx";
import { ConversationAvatar, conversationTitle, primaryConversation } from "./conversation-presentation.tsx";
import { ConversationEntry } from "./conversation-row.tsx";

export function MessagesList({
	current,
	contacts,
	onOpen,
	acceptImageDrop = false,
	onOpenVisits,
	incoming = false,
	visitsSelected = false,
	onOpenMeetings,
}: {
	current: string | null;
	contacts?: readonly Member[] | undefined;
	onOpen: (id: string, drop?: { conversationId: string; files: File[] }) => void;
	acceptImageDrop?: boolean;
	onOpenVisits?: () => void;
	incoming?: boolean;
	visitsSelected?: boolean;
	onOpenMeetings?: () => void;
}) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const bot = useBot();
	const conversations = useConversations();
	const items = conversations.data?.items;
	const primary = primaryConversation(items, bot?.id);
	const visible = useMemo(
		() =>
			items
				?.filter(
					(conversation) => !conversation.hiddenFromMessages && (mode !== "mobile" || conversation.id !== primary?.id),
				)
				.sort((a, b) => Number(b.pinned) - Number(a.pinned)),
		[items, mode, primary?.id],
	);
	const person = usePerson();
	const { pin, remove, markRead, markUnread } = useConversationListActions();
	const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
	const busy = pin.isPending || remove.isPending || markRead.isPending || markUnread.isPending;
	const visits = visible?.filter((conversation) => conversation.visit?.role === "host");
	const visitUnread = visits?.some((visit) => visit.unreadCount > 0) ? 1 : 0;
	const label = t(incoming ? "visits.incoming" : "nav.messages");
	const openEntry = (conversation: Conversation, files?: File[]) =>
		onOpen(
			conversation.id === primary?.id ? MAIN_CONVERSATION : conversation.id,
			files ? { conversationId: conversation.id, files } : undefined,
		);
	const showEntry = (conversation: Conversation) => (
		<ConversationEntry
			key={conversation.id}
			conversation={conversation}
			current={current}
			personId={person?.id}
			bot={bot}
			primary={primary?.id}
			contacts={contacts}
			locale={i18n.resolvedLanguage ?? i18n.language}
			t={t}
			actions={[
				{
					label: t(conversation.pinned ? "messages.unpin" : "messages.pin"),
					icon: conversation.pinned ? <PinOff /> : <Pin />,
					onSelect: () => pin.mutate({ id: conversation.id, pinned: !conversation.pinned }),
					disabled: busy,
				},
				conversation.unreadCount > 0
					? {
							label: t("messages.markRead"),
							icon: <MailOpen />,
							onSelect: () => markRead.mutate(conversation.id),
							disabled: busy,
						}
					: {
							label: t("messages.markUnread"),
							icon: <Mail />,
							onSelect: () => markUnread.mutate(conversation.id),
							// Nothing to step back from in a chat without messages.
							disabled: busy || !conversation.lastMessage,
						},
				{
					label: t("messages.delete"),
					icon: <Trash2 />,
					tone: "danger",
					onSelect: () => {
						remove.reset();
						const title =
							conversation.kind === "system"
								? t("friendRequests.notifications")
								: conversationTitle(conversation, person?.id);
						setDeleting({ id: conversation.id, title });
					},
					disabled: busy,
				},
			]}
			onOpen={() => openEntry(conversation)}
			onDropImages={
				acceptImageDrop &&
				conversation.kind !== "system" &&
				!conversation.closedReason &&
				conversation.visit?.role !== "host"
					? (files) => openEntry(conversation, files)
					: undefined
			}
		/>
	);
	return (
		<ListFrame
			title={!incoming && mode === "mobile" ? "" : label}
			fullWidthOnPhone
			action={incoming ? null : <ChatActions onOpen={onOpen} {...(onOpenMeetings ? { onOpenMeetings } : {})} />}
		>
			{conversations.isError ? (
				<Button variant="link" onClick={() => void conversations.refetch()}>
					{t("app.retry")}
				</Button>
			) : null}
			{pin.isError ? (
				<p role="alert" className="px-[var(--spacing-3)] text-caption text-[var(--color-danger)]">
					{t("messages.pinFailed")}
				</p>
			) : null}
			{markRead.isError || markUnread.isError ? (
				<p role="alert" className="px-[var(--spacing-3)] text-caption text-[var(--color-danger)]">
					{t("messages.markFailed")}
				</p>
			) : null}
			<ConversationList label={label} fullWidth={mode === "mobile"}>
				{incoming
					? visits?.map(showEntry)
					: visible?.filter((conversation) => conversation.visit?.role !== "host").map(showEntry)}
				{incoming && visits?.length === 0 ? (
					<EmptyState as="li" variant="inline" title={t("visits.incomingEmpty")} />
				) : null}
				{!incoming && visits?.length && onOpenVisits ? (
					<ConversationRow
						leading={<ConversationAvatar conversation="inbox" />}
						title={t("visits.incoming")}
						preview={t("messages.muted")}
						badge={<UnreadBadge count={visitUnread} muted label={t("visits.incomingUnread")} />}
						selected={visitsSelected}
						onClick={onOpenVisits}
					/>
				) : null}
			</ConversationList>
			{deleting ? (
				<ConfirmDialog
					open
					title={t("messages.deleteTitle")}
					body={t("messages.deleteBody", { name: deleting.title })}
					confirmLabel={t("messages.delete")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					backLabel={t("app.back")}
					busy={remove.isPending}
					error={remove.isError ? t("messages.deleteFailed") : null}
					onCancel={() => {
						if (!remove.isPending) setDeleting(null);
					}}
					onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
				/>
			) : null}
		</ListFrame>
	);
}
