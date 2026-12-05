import type { Member, SkillSummary } from "@yonder/protocol";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { completionItems } from "./completion/items.ts";
import { Composer } from "./composer.tsx";
import type { ComposerProps } from "./composer-props.ts";
import { ComposerStatus } from "./composer-status.tsx";
import type { useFrameChat } from "./use-frame-chat.ts";
import { useVisitRelay } from "./visit-relay.tsx";

type FrameChat = ReturnType<typeof useFrameChat>;

/** Whose composer this is: the AI's (accent icon), a person's chat, or an item's own conversation. */
export type ComposerKind = "ai" | "person" | "item";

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
	onMeeting,
	disconnected,
	sendOnEnter,
	skills,
	contacts,
	bot,
	kind,
	personId,
	taskSelection,
	api,
	onAfterSend,
}: {
	draft: FrameChat["draft"];
	chat: FrameChat;
	compact: FrameChat["compact"];
	microphoneOccupied: boolean;
	onVoiceActivityChange: (active: boolean) => void;
	recipientName: string | null;
	mobilePicker: boolean;
	onAttachmentPanelChange: ((open: boolean) => void) | undefined;
	onMeeting: (() => void) | undefined;
	disconnected: boolean;
	sendOnEnter: boolean;
	skills: readonly SkillSummary[] | undefined;
	contacts: readonly Member[] | undefined;
	bot: Member | undefined;
	kind: ComposerKind;
	personId: string | undefined;
	taskSelection: string | null;
	api: NonNullable<ComposerProps["speech"]>["transcription"];
	/** Runs after a send is submitted: a page that is not the AI's shows the conversation. */
	onAfterSend?: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	const relay = useVisitRelay(kind === "item" ? undefined : chat.visitRelay, disconnected);
	return (
		<Composer
			microphoneOccupied={microphoneOccupied}
			onVoiceActivityChange={onVoiceActivityChange}
			recipientName={recipientName}
			placeholder={
				kind === "ai"
					? t("chat.composerAi", { name: recipientName ?? bot?.displayName ?? "" })
					: kind === "person"
						? t("chat.composerPerson")
						: undefined
			}
			accent={kind === "ai" ? <Sparkles size={ICON_SIZE.md} /> : undefined}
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
			error={draft.error || chat.directAttachments.error}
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
			visitRelay={relay.action ? { action: relay.action, status: relay.status } : undefined}
			onAcceptCompletion={draft.acceptCompletion}
			onCompact={compact.run}
			commandStatus={<ComposerStatus compact={compact} />}
			onSendVoice={chat.submitVoice}
			speech={{ transcription: api, knownNonce: chat.knownVoiceNonce }}
			onSend={() => {
				void chat.submit();
				onAfterSend?.();
			}}
		/>
	);
}
