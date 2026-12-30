export type ComposerSurfaceMode = "text" | "hold-to-talk" | "attachments" | "fullscreen";

export interface ComposerViewStateInput {
	mobilePicker: boolean;
	voiceScope: string | null;
	scope: string;
	hasModelPicker: boolean;
	filesCount: number;
	multiline: boolean;
	fullscreen: boolean;
	sendOnEnter: boolean;
	voiceActive: boolean;
	hasContent: boolean;
	voiceUnavailable: boolean;
	menuOpen: boolean;
	iosAttachmentsBusy: boolean;
	iosAttachmentsOpen: boolean;
	attachmentPending: boolean;
	hasAttachmentMenu: boolean;
	sending: boolean;
	hasSendVoice: boolean;
}

export interface ComposerViewState {
	mode: ComposerSurfaceMode;
	holdMode: boolean;
	showModel: boolean;
	expanded: boolean;
	enterSends: boolean;
	mobileSend: boolean;
	showSend: boolean;
	holdDisabled: boolean;
	textHoldAvailable: boolean;
	showAttachmentGrid: boolean;
	attachmentPanelOpen: boolean;
}

export function deriveComposerViewState(input: ComposerViewStateInput): ComposerViewState {
	const holdMode = input.mobilePicker && input.voiceScope === input.scope;
	const showModel = !holdMode && input.hasModelPicker;
	const expanded = showModel || (!holdMode && (input.filesCount > 0 || (input.mobilePicker && input.multiline)));
	const enterSends = input.sendOnEnter && !input.fullscreen;
	const mobileSend = input.mobilePicker && enterSends;
	const showSend = !holdMode && (input.voiceActive || input.filesCount > 0 || (input.hasContent && !mobileSend));
	const holdDisabled = input.voiceUnavailable || input.menuOpen || input.iosAttachmentsBusy || input.sending;
	const textHoldAvailable = Boolean(input.mobilePicker && input.hasSendVoice && !holdMode && !holdDisabled);
	const showAttachmentGrid = input.mobilePicker && !input.attachmentPending && input.hasAttachmentMenu;
	const attachmentPanelOpen = input.iosAttachmentsOpen || showAttachmentGrid;
	const mode: ComposerSurfaceMode = input.fullscreen
		? "fullscreen"
		: holdMode
			? "hold-to-talk"
			: attachmentPanelOpen
				? "attachments"
				: "text";

	return {
		mode,
		holdMode,
		showModel,
		expanded,
		enterSends,
		mobileSend,
		showSend,
		holdDisabled,
		textHoldAvailable,
		showAttachmentGrid,
		attachmentPanelOpen,
	};
}
