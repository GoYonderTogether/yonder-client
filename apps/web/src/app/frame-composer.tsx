import type { Member, SkillSummary } from "@yonder/protocol";
import { useTranslation } from "react-i18next";
import { completionItems } from "./completion/items.ts";
import { Composer } from "./composer.tsx";
import type { ComposerProps } from "./composer-props.ts";
import { ComposerStatus } from "./composer-status.tsx";
import type { useFrameChat } from "./use-frame-chat.ts";
import { MAIN_BOT_PATH } from "./use-phone-tabs.ts";

type FrameChat = ReturnType<typeof useFrameChat>;

/**
 * The composer element. Its twenty props each come from a different hook; gathering them here keeps
 * the frame's own body about layout. The frame still decides when the dock shows it.
 */
export function FrameComposer({
	draft,
	chat,
	compact,
	microphoneOccupied,
	onVoiceActivityChange,
	recipientName,
	mobilePicker,
	onAttachmentPanelChange,
	drawerOpen,
	onMeeting,
	disconnected,
	sendOnEnter,
	skills,
	contacts,
	bot,
	tab,
	personId,
	taskSelection,
	conversation,
	selection,
	api,
	onNavigate,
}: {
	draft: FrameChat["draft"];
	chat: FrameChat;
	compact: FrameChat["compact"];
	microphoneOccupied: boolean;
	onVoiceActivityChange: (active: boolean) => void;
	recipientName: string | null;
	mobilePicker: boolean;
	onAttachmentPanelChange: ((open: boolean) => void) | undefined;
	drawerOpen: boolean;
	onMeeting: (() => void) | undefined;
	disconnected: boolean;
	sendOnEnter: boolean;
	skills: readonly SkillSummary[] | undefined;
	contacts: readonly Member[] | undefined;
	bot: Member | undefined;
	tab: string;
	personId: string | undefined;
	taskSelection: string | null;
	conversation: { id: string } | undefined;
	selection: string | null;
	api: NonNullable<ComposerProps["speech"]>["transcription"];
	onNavigate: (path: string) => void;
}) {
	const { t } = useTranslation();
	return (
		<Composer
			microphoneOccupied={microphoneOccupied}
			onVoiceActivityChange={onVoiceActivityChange}
			recipientName={recipientName}
			draft={draft.text}
			onDraftChange={draft.setText}
			readOnly={!draft.loaded}
			editorRef={chat.editorRef}
			files={draft.files}
			quotaOwnerId={personId}
			onFiles={draft.addFiles}
			pickedFiles={chat.directAttachments.enabled ? chat.directAttachments : undefined}
			onRemoveFile={draft.removeFile}
			onRetryFile={draft.retryFile}
			onOriginalFileChange={draft.toggleOriginal}
			scope={`${personId}:${chat.scope}`}
			mobilePicker={mobilePicker}
			onAttachmentPanelChange={onAttachmentPanelChange}
			onMeeting={onMeeting}
			error={draft.error || chat.directAttachments.error || (chat.stopFailed ? t("botStatus.stopFailed") : undefined)}
			onStopReply={chat.stopReply}
			stoppingReply={chat.stopping}
			disabled={chat.blocked || (taskSelection === "new" && disconnected)}
			disconnected={disconnected}
			sendOnEnter={sendOnEnter}
			completionItems={completionItems(
				chat.hasBot ? (skills ?? []) : [],
				contacts ?? [],
				chat.target?.members ?? [],
				bot,
				chat.target ? t("skills.compact") : undefined,
			)}
			selectedSkillIds={draft.skillIds}
			bindings={draft.bindings ?? []}
			visitRelay={tab === "messages" ? chat.visitRelay : undefined}
			onAcceptCompletion={draft.acceptCompletion}
			onCompact={compact.run}
			commandStatus={<ComposerStatus compact={compact} />}
			onSendVoice={chat.submitVoice}
			speech={{ transcription: api, knownNonce: chat.knownVoiceNonce }}
			onSend={() => {
				void chat.submit();
				if (taskSelection || !conversation) return;
				if (!drawerOpen && tab !== "contacts" && (tab !== "messages" || !selection)) onNavigate(MAIN_BOT_PATH);
			}}
		/>
	);
}
