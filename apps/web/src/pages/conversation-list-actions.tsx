import type { Conversation, Member } from "@yonder/protocol";
import { useBot, useConversationListActions, usePerson } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Mail, MailOpen, Pin, PinOff, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { isMixedGroup, isPeopleConversation, PEOPLE_ENABLED } from "../app/conversation-path.ts";
import { useScopedNotice } from "../features/shared/notice.tsx";
import { conversationTitle } from "./conversation-presentation.tsx";
import { ConversationEntry } from "./conversation-row.tsx";

export interface EntryDrop {
	conversationId: string;
	files: File[];
}

/**
 * Rows for the People and visits lists: pin, read state and delete, and the confirmation they share,
 * so a pending mutation disables every row's menu together. A merged row still addresses each chat separately.
 */
export function useConversationEntries({
	current,
	contacts,
	acceptImageDrop = false,
	swipeActions = false,
	onOpen,
}: {
	current: string | null;
	contacts?: readonly Member[] | undefined;
	acceptImageDrop?: boolean;
	swipeActions?: boolean;
	onOpen: (conversation: Conversation, drop?: EntryDrop) => void;
}) {
	const { t, i18n } = useTranslation();
	const feedback = useScopedNotice("conversation-list");
	const person = usePerson();
	const bot = useBot();
	const { pin, remove, markRead, markUnread } = useConversationListActions();
	const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
	const [removing, setRemoving] = useState(false);
	const [removeFailed, setRemoveFailed] = useState(false);
	const busy = pin.isPending || remove.isPending || markRead.isPending || markUnread.isPending || removing;
	const open = (conversation: Conversation, files?: File[]) =>
		onOpen(conversation, files ? { conversationId: conversation.id, files } : undefined);

	const entry = (conversation: Conversation, pair?: Conversation, ownerOfBot = false) => {
		const halves = pair ? [conversation, pair] : [conversation];
		const feedbackFor = (key: "messages.pinFailed" | "messages.markFailed") => {
			feedback.dismiss(key);
			return { onError: () => feedback.show({ key, text: t(key), tone: "error" }) };
		};
		const actions = halves.flatMap((half) => {
			if (PEOPLE_ENABLED && isMixedGroup(half, person?.id)) return [];
			const name = half.kind === "system" ? t("friendRequests.notifications") : conversationTitle(half, person?.id);
			const title = half === pair ? t("people.botCaption", { name }) : name;
			const label = (action: string) => (pair ? `${action} · ${title}` : action);
			return [
				{
					label: label(t(half.pinned ? "messages.unpin" : "messages.pin")),
					icon: half.pinned ? <PinOff /> : <Pin />,
					onSelect: () => pin.mutate({ id: half.id, pinned: !half.pinned }, feedbackFor("messages.pinFailed")),
					disabled: busy,
				},
				half.unreadCount > 0
					? {
							label: label(t("messages.markRead")),
							icon: <MailOpen />,
							onSelect: () => markRead.mutate(half.id, feedbackFor("messages.markFailed")),
							disabled: busy,
						}
					: {
							label: label(t("messages.markUnread")),
							icon: <Mail />,
							onSelect: () => markUnread.mutate(half.id, feedbackFor("messages.markFailed")),
							disabled: busy || !half.lastMessage,
						},
				{
					label: label(t("messages.delete")),
					icon: <Trash2 />,
					tone: "danger" as const,
					onSelect: () => {
						remove.reset();
						setRemoveFailed(false);
						setDeleting({ id: half.id, title });
					},
					disabled: busy,
				},
			];
		});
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
				actions={actions}
				swipeActions={swipeActions && !pair ? actions.filter((action) => action.tone !== "danger") : undefined}
				onOpen={() => open(conversation)}
				onDropImages={
					acceptImageDrop &&
					isPeopleConversation(conversation) &&
					!conversation.closedReason &&
					conversation.members.some((m) => m.memberId === person?.id)
						? (files) => open(conversation, files)
						: undefined
				}
			/>
		);
	};

	async function confirmDelete(id: string) {
		setRemoving(true);
		setRemoveFailed(false);
		try {
			await remove.mutateAsync(id);
			setDeleting(null);
		} catch {
			setRemoveFailed(true);
		} finally {
			setRemoving(false);
		}
	}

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
			onConfirm={() => void confirmDelete(deleting.id)}
		/>
	) : null;
	return { entry, dialog };
}
