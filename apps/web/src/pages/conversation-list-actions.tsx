import type { Conversation, Member } from "@yonder/protocol";
import { useBot, useConversationListActions, usePerson } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Mail, MailOpen, Pin, PinOff, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { conversationTitle } from "./conversation-presentation.tsx";
import { ConversationEntry } from "./conversation-row.tsx";

export interface EntryDrop {
	conversationId: string;
	files: File[];
}

/**
 * Rows for the People and visits lists: pin, read state and delete, and the confirmation they share,
 * so a pending mutation disables every row's menu together. A person's chat and their Bot's chat in
 * one row are read and deleted together.
 */
export function useConversationEntries({
	current,
	contacts,
	acceptImageDrop = false,
	onOpen,
}: {
	current: string | null;
	contacts?: readonly Member[] | undefined;
	acceptImageDrop?: boolean;
	onOpen: (conversation: Conversation, drop?: EntryDrop) => void;
}) {
	const { t, i18n } = useTranslation();
	const person = usePerson();
	const bot = useBot();
	const { pin, remove, markRead, markUnread } = useConversationListActions();
	const [deleting, setDeleting] = useState<{ ids: string[]; title: string } | null>(null);
	const [removing, setRemoving] = useState(false);
	const [removeFailed, setRemoveFailed] = useState(false);
	const busy = pin.isPending || remove.isPending || markRead.isPending || markUnread.isPending || removing;
	const open = (conversation: Conversation, files?: File[]) =>
		onOpen(conversation, files ? { conversationId: conversation.id, files } : undefined);

	const entry = (conversation: Conversation, pair?: Conversation, ownerOfBot = false) => {
		const halves = pair ? [conversation, pair] : [conversation];
		const unread = halves.some((half) => half.unreadCount > 0);
		return (
			<ConversationEntry
				key={conversation.id}
				conversation={conversation}
				pair={pair}
				ownerOfBot={ownerOfBot}
				current={current}
				personId={person?.id}
				bot={bot}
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
					unread
						? {
								label: t("messages.markRead"),
								icon: <MailOpen />,
								onSelect: () => {
									for (const half of halves) if (half.unreadCount > 0) markRead.mutate(half.id);
								},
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
							setRemoveFailed(false);
							const title =
								conversation.kind === "system"
									? t("friendRequests.notifications")
									: conversationTitle(conversation, person?.id);
							setDeleting({ ids: halves.map((half) => half.id), title });
						},
						disabled: busy,
					},
				]}
				onOpen={() => open(conversation)}
				onDropImages={
					acceptImageDrop &&
					conversation.kind !== "system" &&
					!conversation.closedReason &&
					conversation.visit?.role !== "host"
						? (files) => open(conversation, files)
						: undefined
				}
			/>
		);
	};

	async function confirmDelete(ids: string[]) {
		setRemoving(true);
		setRemoveFailed(false);
		try {
			for (const id of ids) await remove.mutateAsync(id);
			setDeleting(null);
		} catch {
			setRemoveFailed(true);
		} finally {
			setRemoving(false);
		}
	}

	const notices = (
		<>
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
		</>
	);
	const dialog = deleting ? (
		<ConfirmDialog
			open
			title={t("messages.deleteTitle")}
			body={t("messages.deleteBody", { name: deleting.title })}
			confirmLabel={t("messages.delete")}
			cancelLabel={t("app.cancel")}
			closeLabel={t("app.close")}
			backLabel={t("app.back")}
			busy={removing}
			error={removeFailed ? t("messages.deleteFailed") : null}
			onCancel={() => {
				if (!removing) setDeleting(null);
			}}
			onConfirm={() => void confirmDelete(deleting.ids)}
		/>
	) : null;
	return { entry, notices, dialog };
}
