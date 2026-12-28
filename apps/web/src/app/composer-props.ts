import type { Endpoints } from "@yonder/api-client";
import type { ReactNode, RefObject } from "react";
import type { Spoken } from "../lib/chat-voice.ts";
import type { CompletionBinding, CompletionMarker, TextEditRange } from "./completion/bindings.ts";
import type { CompletionItem } from "./completion/tokens.ts";
import type { DraftFile } from "./use-chat-draft.ts";
import type { useDirectAttachmentSend } from "./use-direct-attachment-send.ts";
import type { VisitRelayAction } from "./visit-relay.tsx";

export interface ComposerProps {
	/** The recipient can be included in the accessible name. */
	recipientName: string | null;
	/** Overrides the accessible name without adding visible text to the empty field. */
	inputLabel?: string | undefined;
	placeholder?: string | undefined;
	/** The draft lives in the frame, so it survives the composer leaving the screen (「我」, a resize). */
	draft: string;
	onDraftChange: (value: string, edit?: TextEditRange) => void;
	onSend: () => void;
	onEditorTap?: (() => void) | undefined;
	onSendVoice?: (input: Spoken, signal: AbortSignal) => Promise<unknown>;
	speech?: {
		conversationId?: string | undefined;
		transcription?: Pick<Endpoints, "openVoiceSocket"> | undefined;
	};
	/** A send (upload included) is in flight before it can be committed. */
	sending?: boolean;
	onCancelSend?: () => void;
	disabled: boolean;
	disconnected: boolean;
	sendOnEnter: boolean;
	completionItems?: readonly CompletionItem[];
	selectedSkillIds?: readonly string[];
	bindings?: readonly CompletionBinding[];
	onAcceptCompletion?: (text: string, marker: CompletionMarker, edit: TextEditRange) => void;
	onCompact?: () => void;
	commandStatus?: ReactNode;
	modelPicker?: ReactNode;
	readingSource?: ReactNode;
	recordAction?: ReactNode;
	visitRelay?: { action: VisitRelayAction; status: ReactNode } | undefined;
	files?: DraftFile[];
	onFiles?: (files: File[]) => void;
	pickedFiles?:
		| (Pick<ReturnType<typeof useDirectAttachmentSend>, "send" | "retry" | "discard" | "failed"> & {
				files?: DraftFile[] | undefined;
				busy?: boolean;
				ready?: boolean;
		  })
		| undefined;
	onRemoveFile?: (id: string) => void;
	mobilePicker?: boolean;
	onAttachmentPanelChange?: ((open: boolean) => void) | undefined;
	onMeeting?: (() => void) | undefined;
	scope?: string;
	error?: string | undefined;
	cacheFailed?: boolean | undefined;
	readOnly?: boolean;
	editorRef?: RefObject<HTMLTextAreaElement | null>;
	microphoneOccupied?: boolean;
	onVoiceActivityChange?: (active: boolean) => void;
}
