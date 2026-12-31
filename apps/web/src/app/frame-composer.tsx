import type { ConversationGroupContext } from "@yonder/chat-model";
import { IconButton } from "@yonder/ui-components";
import { useData, useSkills, useTaskSessionModelSaving } from "@yonder/ui-data";
import { X } from "lucide-react";
import { type RefObject, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { McpApproval } from "../features/me/connectors/mcp-chat.tsx";
import { voiceDuration, voiceFiles } from "../lib/chat-voice.ts";
import { isDesktopExperience } from "../lib/platform.ts";
import { ItemModelPicker } from "../pages/item-model-picker.tsx";
import { VoiceMessage } from "../pages/voice-message.tsx";
import { completionItems } from "./completion/items.ts";
import { Composer } from "./composer.tsx";
import { ComposerStatus } from "./composer-status.tsx";
import { isPeopleConversation, PEOPLE_ENABLED } from "./conversation-path.ts";
import { ModelPicker } from "./model-picker.tsx";
import { ReadingSourceChip } from "./reading-source.tsx";
import type { useFrameChat } from "./use-frame-chat.ts";
import { useVisitRelay } from "./visit-relay.tsx";
import { VoiceRetry } from "./voice-retry.tsx";

/** The mobile shell may retain two composer docks during a transition. Only the frame owns the header action. */
export function FrameReadingSource({
	placement,
	chat,
	onFocusDraft,
}: {
	chat: ReturnType<typeof useFrameChat>;
	placement: "timeline" | "document";
	onFocusDraft: () => void;
}) {
	const { draft } = chat;
	const target = chat.target;
	return (
		<ReadingSourceChip
			placement={placement}
			readingQuote={draft.readingQuote}
			onQuote={draft.setReadingQuote}
			conversationId={chat.scope}
			task={chat.task}
			conversationKind={target?.kind}
			hasVisit={Boolean(target?.visit)}
			isMainBot={chat.allowReadingQuote}
			inPage
			disabled={chat.blocked || !draft.loaded}
			onFocusDraft={onFocusDraft}
		/>
	);
}

export function FrameComposer({
	readingSource,
	chat,
	group,
	microphoneOccupied,
	onVoiceActivityChange,
	onAttachmentPanelChange,
	onMeeting,
	disconnected,
	sheetEditor,
	onShowHistory,
}: {
	chat: ReturnType<typeof useFrameChat>;
	group: ConversationGroupContext;
	readingSource?: React.ReactNode;
	microphoneOccupied: boolean;
	onVoiceActivityChange: (active: boolean) => void;
	onAttachmentPanelChange: ((open: boolean) => void) | undefined;
	onMeeting: (() => void) | undefined;
	disconnected: boolean;
	sheetEditor?: RefObject<HTMLTextAreaElement | null> | undefined;
	onShowHistory?: ((focus?: boolean) => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const { api } = useData();
	const skills = useSkills();
	const { bot, contacts, personId } = group;
	const mobilePicker = !isDesktopExperience();
	const { draft, compact, setVoiceActive } = chat;
	const handleVoiceActivityChange = useCallback(
		(active: boolean) => {
			setVoiceActive(active);
			onVoiceActivityChange(active);
		},
		[setVoiceActive, onVoiceActivityChange],
	);
	// A run linked to an existing chat has no task-session model settings of its own.
	const modelSession = chat.task === chat.target?.id ? chat.task : null;
	const savingModel = useTaskSessionModelSaving(modelSession);
	const retryDisabled =
		savingModel ||
		chat.blocked ||
		disconnected ||
		chat.directAttachments.failed ||
		chat.directAttachments.busy ||
		chat.directAttachments.ready === false;
	const unsent = draft.unsentVoice?.spoken;
	const humanChat = PEOPLE_ENABLED && chat.target && isPeopleConversation(chat.target);
	const parts = useMemo(() => (unsent && "parts" in unsent ? voiceFiles(unsent) : []), [unsent]);
	const recipientName = chat.recipientName ?? bot?.displayName ?? null;
	const relay = useVisitRelay(chat.task ? undefined : chat.visitRelay, disconnected);
	const editor = sheetEditor ?? chat.editorRef;
	const focusHistory = () => (sheetEditor ? editor.current?.focus({ preventScroll: true }) : onShowHistory?.(true));
	return (
		<>
			{unsent && !chat.voiceBusy ? (
				<div className="flex min-w-0 items-center justify-end gap-[var(--spacing-2)]">
					<VoiceRetry retry={chat.retryVoice} disabled={retryDisabled} />
					{"text" in unsent ? (
						<span className="message-bubble message-bubble-outgoing truncate">{unsent.text}</span>
					) : parts[0] ? (
						<VoiceMessage
							key={unsent.nonce}
							self
							durationMs={voiceDuration(unsent)}
							attachment={{
								id: unsent.nonce,
								kind: "audio",
								name: parts[0].name,
								mimeType: parts[0].type,
								size: parts[0].size,
							}}
							localParts={parts}
						/>
					) : null}
					<IconButton size="sm" aria-label={t("app.cancel")} onClick={() => void draft.setUnsentVoice()}>
						<X size={16} aria-hidden />
					</IconButton>
				</div>
			) : null}
			{chat.allowReadingQuote && chat.target && !chat.focus && !disconnected && draft.loaded && (
				<McpApproval key={chat.target.id} conversationId={chat.target.id} />
			)}
			<Composer
				readingSource={readingSource}
				modelPicker={
					chat.task === "new" ? (
						chat.newTaskModel && <ModelPicker {...chat.newTaskModel} allowLocal />
					) : modelSession ? (
						<ItemModelPicker key={modelSession} itemId={modelSession} />
					) : null
				}
				microphoneOccupied={microphoneOccupied || chat.voiceBusy || !!draft.unsentVoice}
				onVoiceActivityChange={handleVoiceActivityChange}
				recipientName={recipientName}
				placeholder={
					chat.focus
						? t(chat.focus.anchor ? "tasks.replyToItem" : "tasks.replyInMainChat")
						: (humanChat || onShowHistory) && recipientName
							? t("chat.composerRecipient", { name: recipientName })
							: undefined
				}
				inputLabel={chat.task ? undefined : t("chat.composerAi", { name: recipientName ?? "" })}
				draft={draft.text}
				onDraftChange={draft.setText}
				readOnly={!draft.loaded || Boolean(chat.focus && !chat.focus.anchor)}
				editorRef={editor}
				onEditorTap={onShowHistory && !sheetEditor ? focusHistory : undefined}
				files={draft.files}
				sending={draft.sending}
				onFiles={draft.addFiles}
				pickedFiles={chat.directAttachments.enabled ? chat.directAttachments : undefined}
				onRemoveFile={draft.removeFile}
				scope={`${personId}:${chat.scope}`}
				mobilePicker={mobilePicker}
				onAttachmentPanelChange={onAttachmentPanelChange}
				onMeeting={onMeeting}
				error={draft.error}
				cacheFailed={draft.cacheFailed || chat.directAttachments.error === "chat.cacheFailed"}
				disabled={savingModel || chat.blocked || (chat.task === "new" && disconnected)}
				disconnected={disconnected}
				sendOnEnter
				completionItems={completionItems(
					chat.hasBot ? (skills.data?.items ?? []) : [],
					humanChat ? [] : (contacts ?? []),
					chat.target?.members ?? [],
					humanChat ? undefined : (bot ?? undefined),
					i18n.language,
					chat.target && !humanChat ? t("skills.compact") : undefined,
				)}
				selectedSkillIds={draft.skillIds}
				bindings={draft.bindings ?? []}
				visitRelay={relay.action ? { action: relay.action, status: relay.status } : undefined}
				onAcceptCompletion={draft.acceptCompletion}
				onCompact={compact.run}
				commandStatus={<ComposerStatus compact={compact} />}
				onSendVoice={chat.submitVoice}
				speech={{ transcription: api, conversationId: chat.target?.id }}
				onSend={() => {
					void chat.submit();
					onShowHistory?.();
				}}
			/>
		</>
	);
}
