import type { CachedMessage } from "@yonder/ui-data";
import {
	ApiError,
	chatCacheGeneration,
	useContacts,
	useData,
	useDeleteMessage,
	useMessageFeedback,
	useRecallMessage,
	useRecordActions,
} from "@yonder/ui-data";
import { ConfirmDialog, PEOPLE_ENABLED } from "@yonder/ui-shell";
import { type ComponentProps, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { splitExcerpt } from "../app/composer-quote.tsx";
import { useAppNotice } from "../features/shared/notice.tsx";
import { ChatShareDialog } from "./chat-share-dialog.tsx";
import { messageCanForward } from "./conversation-message-menu-rows.tsx";
import { ConversationMessages, isOwnedBotChat } from "./conversation-messages.tsx";
import { ForwardMessageDialog } from "./forward-message-dialog.tsx";
import { ConversationExpansions } from "./long-message-collapse.tsx";
import { sharedPlainText } from "./message-preview.ts";
import { MessageSelectionBar } from "./message-selection.tsx";

function messageActionError(error: unknown, fallback: string) {
	if (!(error instanceof ApiError)) return fallback;
	if (error.code === "recall_window_closed") return "chat.recallWindowClosed";
	if (error.code === "not_allowed") return "chat.messageActionNotAllowed";
	if (error.code === "not_found") return "chat.quoteUnavailable";
	return fallback;
}

export function MessageDeleteDialog({
	ownedBotChat,
	count = 1,
	busy,
	onClose,
	onDelete,
	error,
}: {
	ownedBotChat: boolean;
	count?: number;
	busy: boolean;
	onClose: () => void;
	onDelete: () => void;
	error?: unknown;
}) {
	const { t } = useTranslation();
	return (
		<ConfirmDialog
			open
			title={count > 1 ? t("chat.deleteMessagesTitle", { count }) : t("chat.deleteMessageTitle")}
			body={t(ownedBotChat ? "chat.deleteMessageBotBody" : "chat.deleteMessageForMeBody")}
			confirmLabel={t("chat.deleteMessage")}
			cancelLabel={t("app.cancel")}
			closeLabel={t("app.close")}
			backLabel={t("app.back")}
			busy={busy}
			error={error ? t(messageActionError(error, "chat.deleteMessageFailed")) : null}
			onCancel={() => {
				if (!busy) onClose();
			}}
			onConfirm={onDelete}
		/>
	);
}

export function shareText(messages: readonly CachedMessage[]) {
	if (
		!messages.every((m) => m.body?.trim() && !m.attachments.length && !m.memberCard && !m.recordingQuote && !m.recalled)
	)
		return undefined;
	const parts = messages.map(({ body }) => {
		const value = body ?? "";
		return sharedPlainText(splitExcerpt(value)?.text ?? value);
	});
	return parts.every(Boolean) ? parts.join("\n\n") : undefined;
}
export function selectedShareText(items: ComponentProps<typeof ConversationMessages>["items"], ids: string[]) {
	const messages: CachedMessage[] = [];
	for (const id of ids) {
		const message = items.find((item) => item.id === id);
		if (!message || !messageCanForward(message) || message.voice) return;
		messages.push(message);
	}
	return shareText(messages);
}

export function InteractiveConversationMessages({
	mainBotHome,
	...props
}: ComponentProps<typeof ConversationMessages> & { mainBotHome?: boolean }) {
	const { t } = useTranslation();
	const notify = useAppNotice();
	const { conversation, person, bot, selection } = props;
	const { storage, flushQueryCache } = useData();
	const contacts = useContacts();
	const members = props.contacts ?? contacts.data?.items;
	const recall = useRecallMessage(conversation.id);
	const remove = useDeleteMessage(conversation.id);
	const feedback = useMessageFeedback(conversation.id);
	const { change } = useRecordActions();
	const voting = useRef(new Set<string>());
	const [dialog, setDialog] = useState<
		| { type: "forward"; messageIds: string[]; onComplete?: (() => void) | undefined }
		| { type: "delete"; messageIds: string[] }
	>();
	const ShareDialog =
		PEOPLE_ENABLED && dialog?.type === "forward" && dialog.onComplete ? ForwardMessageDialog : ChatShareDialog;
	const showFailure = (messageId: string, error: unknown, fallback: string) =>
		notify({ key: `${fallback}-${messageId}`, text: t(messageActionError(error, fallback)), tone: "error" });

	return (
		<ConversationExpansions
			storage={storage}
			flushQueryCache={flushQueryCache}
			personId={mainBotHome ? person?.id : undefined}
			conversationId={conversation.id}
		>
			<ConversationMessages
				{...props}
				contacts={members}
				messageActions={{
					record: (message) => {
						const id = message.meeting
							? `recording:${message.meeting.id}`
							: (message.attachments?.length ? "attachment:" : "message:") + message.id;
						change.mutate(
							{ id, saved: true },
							{
								onSuccess: () => notify({ key: id, tone: "success", text: t("records.saved") }),
								onError: () => notify({ key: id, text: t("records.failed"), tone: "error" }),
							},
						);
					},
					forward: (message) => setDialog({ type: "forward", messageIds: [message.id] }),
					delete: (message) => {
						remove.reset();
						setDialog({ type: "delete", messageIds: [message.id] });
					},
					recall: (message) =>
						void recall.mutateAsync(message.id).catch((error) => showFailure(message.id, error, "chat.recallFailed")),
					feedback: (message, value) => {
						if (voting.current.has(message.id)) return;
						voting.current.add(message.id);
						void feedback
							.mutateAsync({ messageId: message.id, value })
							.catch((error) => showFailure(message.id, error, "chat.feedbackFailed"))
							.finally(() => voting.current.delete(message.id));
					},
				}}
			/>
			{selection?.active ? (
				<MessageSelectionBar
					selection={selection}
					onForward={() =>
						setDialog({
							type: "forward",
							messageIds: selection.messages.map((message) => message.id),
							onComplete: selection.clear,
						})
					}
					onDelete={() => {
						remove.reset();
						setDialog({ type: "delete", messageIds: selection.messages.map((message) => message.id) });
					}}
				/>
			) : null}
			{dialog?.type === "forward" ? (
				<ShareDialog
					sourceConversationId={conversation.id}
					viewer={PEOPLE_ENABLED ? { bot, contacts: members, personId: person?.id } : undefined}
					messageIds={dialog.messageIds}
					text={selectedShareText(props.items, dialog.messageIds)}
					personId={person?.id}
					onClose={() => setDialog(undefined)}
					onComplete={dialog.onComplete}
				/>
			) : null}
			{dialog?.type === "delete" ? (
				<MessageDeleteDialog
					count={dialog.messageIds.length}
					ownedBotChat={isOwnedBotChat(conversation, person, bot, members)}
					busy={remove.isPending}
					onClose={() => setDialog(undefined)}
					onDelete={async () => {
						const generation = chatCacheGeneration();
						for (const [index, id] of dialog.messageIds.entries()) {
							if (generation !== chatCacheGeneration()) return;
							try {
								await remove.mutateAsync(id);
							} catch {
								setDialog({ type: "delete", messageIds: dialog.messageIds.slice(index) });
								return;
							}
						}
						setDialog(undefined);
						selection?.clear();
					}}
					error={remove.error}
				/>
			) : null}
		</ConversationExpansions>
	);
}
