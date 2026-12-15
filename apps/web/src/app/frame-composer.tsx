import type { Member, SkillSummary } from "@yonder/protocol";
import { IconButton } from "@yonder/ui-components";
import { useTaskSessionModelSaving } from "@yonder/ui-data";
import { X } from "lucide-react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { voiceDuration } from "../lib/chat-voice.ts";
import { ItemModelPicker } from "../pages/item-model-picker.tsx";
import { completionItems } from "./completion/items.ts";
import { Composer } from "./composer.tsx";
import type { ComposerProps } from "./composer-props.ts";
import { ComposerStatus } from "./composer-status.tsx";
import { ModelPicker } from "./model-picker.tsx";
import { ReadingSourceChip } from "./reading-source.tsx";
import type { useFrameChat } from "./use-frame-chat.ts";
import { useVisitRelay } from "./visit-relay.tsx";
import { VoiceRetry } from "./voice-retry.tsx";

type FrameChat = ReturnType<typeof useFrameChat>;

export function FrameComposer({
	chat,
	microphoneOccupied,
	onVoiceActivityChange,
	mobilePicker,
	onAttachmentPanelChange,
	onMeeting,
	disconnected,
	skills,
	contacts,
	bot,
	personId,
	taskSelection,
	api,
	sheetEditor,
	onShowHistory,
}: {
	chat: FrameChat;
	microphoneOccupied: boolean;
	onVoiceActivityChange: (active: boolean) => void;
	mobilePicker: boolean;
	onAttachmentPanelChange: ((open: boolean) => void) | undefined;
	onMeeting: (() => void) | undefined;
	disconnected: boolean;
	skills: readonly SkillSummary[] | undefined;
	contacts: readonly Member[] | undefined;
	bot: Member | undefined;
	personId: string | undefined;
	taskSelection: string | null;
	api: NonNullable<ComposerProps["speech"]>["transcription"];
	sheetEditor?: RefObject<HTMLTextAreaElement | null> | undefined;
	onShowHistory?: ((focus?: boolean) => void) | undefined;
}) {
	const { t } = useTranslation();
	const { draft, compact } = chat;
	// A run linked to an existing chat has no task-session model settings of its own.
	const modelSession = taskSelection === chat.target?.id ? taskSelection : null;
	const savingModel = useTaskSessionModelSaving(modelSession);
	const unsent = !chat.voiceBusy && draft.unsentVoice?.spoken;
	const recipientName = chat.recipientName ?? bot?.displayName ?? null;
	const relay = useVisitRelay(taskSelection ? undefined : chat.visitRelay, disconnected);
	const editor = sheetEditor ?? chat.editorRef;
	const focusHistory = () => (sheetEditor ? editor.current?.focus({ preventScroll: true }) : onShowHistory?.(true));
	return (
		<>
			{onShowHistory && !microphoneOccupied && (
				<ReadingSourceChip
					draft={draft.text}
					onDraft={draft.setText}
					conversationId={chat.scope}
					disabled={chat.blocked || !draft.loaded}
					onFocusDraft={focusHistory}
				/>
			)}
			{unsent ? (
				<div className="flex min-w-0 items-center justify-end gap-[var(--spacing-2)]">
					<VoiceRetry retry={chat.retryVoice} disabled={savingModel || chat.blocked || disconnected} />
					<span className="message-bubble message-bubble-outgoing truncate">
						{"text" in unsent ? unsent.text : `${t("chat.voiceMessage")} · ${Math.ceil(voiceDuration(unsent) / 1000)}″`}
					</span>
					<IconButton size="sm" aria-label={t("app.cancel")} onClick={() => void draft.setUnsentVoice()}>
						<X size={16} aria-hidden />
					</IconButton>
				</div>
			) : null}
			<Composer
				modelPicker={
					taskSelection === "new" ? (
						chat.newTaskModel && <ModelPicker {...chat.newTaskModel} allowLocal />
					) : modelSession ? (
						<ItemModelPicker key={modelSession} itemId={modelSession} />
					) : null
				}
				microphoneOccupied={microphoneOccupied || chat.voiceBusy || !!draft.unsentVoice}
				onVoiceActivityChange={onVoiceActivityChange}
				recipientName={recipientName}
				placeholder={onShowHistory && recipientName ? t("chat.composerRecipient", { name: recipientName }) : undefined}
				inputLabel={taskSelection ? undefined : t("chat.composerAi", { name: recipientName ?? "" })}
				draft={draft.text}
				onDraftChange={draft.setText}
				readOnly={!draft.loaded}
				editorRef={editor}
				onEditorTap={onShowHistory && !sheetEditor ? focusHistory : undefined}
				files={draft.files}
				onFiles={draft.addFiles}
				pickedFiles={chat.directAttachments.enabled ? chat.directAttachments : undefined}
				onRemoveFile={draft.removeFile}
				onRetryFile={draft.retryFile}
				onOriginalFileChange={draft.toggleOriginal}
				scope={`${personId}:${chat.scope}`}
				mobilePicker={mobilePicker}
				onAttachmentPanelChange={onAttachmentPanelChange}
				onMeeting={onMeeting}
				error={draft.error || chat.directAttachments.error}
				disabled={savingModel || chat.blocked || (taskSelection === "new" && disconnected)}
				disconnected={disconnected}
				sendOnEnter={!mobilePicker}
				completionItems={completionItems(
					chat.hasBot ? (skills ?? []) : [],
					contacts ?? [],
					chat.target?.members ?? [],
					bot,
					chat.target ? t("skills.compact") : undefined,
				)}
				selectedSkillIds={draft.skillIds}
				bindings={draft.bindings ?? []}
				visitRelay={relay.action ? { action: relay.action, status: relay.status } : undefined}
				onAcceptCompletion={draft.acceptCompletion}
				onCompact={compact.run}
				commandStatus={<ComposerStatus compact={compact} />}
				onSendVoice={chat.submitVoice}
				speech={{ transcription: api }}
				onSend={() => {
					void chat.submit();
					onShowHistory?.();
				}}
			/>
		</>
	);
}
