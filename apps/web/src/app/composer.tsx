import { ComposerFrame, ComposerLayout } from "@yonder/chat-presentation";
import { Button } from "@yonder/ui-components";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { useMcpPaste } from "../features/me/connectors/mcp-chat.tsx";
import { haptic } from "../lib/haptics.ts";
import { prepareIosChatMicrophone } from "../lib/ios-chat-microphone.ts";
import { CompletionPopup } from "./completion/completion-popup.tsx";
import { useComposerCompletion } from "./completion/use-composer-completion.ts";
import { useTextareaEdit } from "./completion/use-textarea-edit.ts";
import { ComposerAttachmentMenu, ComposerFileInputs } from "./composer-attachment-menu.tsx";
import { ComposerEditor, useComposerEditor } from "./composer-editor.tsx";
import { useFilePicker } from "./composer-file-picker.ts";
import { ComposerFiles } from "./composer-files.tsx";
import {
	IosAttachmentSendStatus,
	IosComposerAttachmentPanel,
	useIosComposerAttachments,
} from "./composer-ios-attachments.tsx";
import { deriveComposerViewState } from "./composer-mode.ts";
import type { ComposerProps } from "./composer-props.ts";
import { ComposerQuoteBar } from "./composer-quote.tsx";
import {
	ComposerAddButton,
	ComposerAlerts,
	ComposerDropOverlay,
	ComposerMobileVoiceToggle,
	ComposerSendButton,
} from "./composer-view.tsx";
import { CHAT_ATTACHMENT_LIMIT, createPastedTextFile, shouldConvertPasteToFile } from "./draft-file.ts";
import { isFileDrag } from "./file-drop-zone.tsx";
import { HoldToTalk } from "./hold-to-talk.tsx";
import { useComposerNotice } from "./use-composer-notice.ts";
import { useComposerVoice } from "./use-composer-voice.ts";
import { useTextSurface } from "./use-text-surface.ts";
import { VoiceControl } from "./voice-control.tsx";
import "./composer.css";
import "./composer-voice.css";

/**
 * The one composer (11 第七节第 3 条). It is mounted once by the frame and stays mounted across tabs,
 * so what was typed survives a tab switch.
 */
export function Composer({
	recipientName,
	inputLabel,
	placeholder,
	draft,
	onDraftChange: setDraft,
	onSend,
	onEditorTap,
	onSendVoice,
	speech,
	sending = false,
	onCancelSend,
	disabled,
	sendOnEnter,
	completionItems = [],
	selectedSkillIds = [],
	bindings = [],
	onAcceptCompletion,
	onCompact,
	commandStatus,
	modelPicker,
	readingSource,
	visitRelay,
	files = [],
	onFiles,
	pickedFiles,
	onRemoveFile,
	mobilePicker = false,
	onAttachmentPanelChange,
	onMeeting,
	scope = "composer",
	error,
	cacheFailed,
	readOnly = false,
	editorRef,
	microphoneOccupied = false,
	onVoiceActivityChange,
}: ComposerProps) {
	const { t } = useTranslation();
	const mcp = useMcpPaste(scope);
	const localInput = useRef<HTMLTextAreaElement>(null);
	const input = editorRef ?? localInput;
	const picker = useRef<HTMLInputElement>(null);
	const imagePicker = useRef<HTMLInputElement>(null);
	const cameraPicker = useRef<HTMLInputElement>(null);
	const addMenu = useRef<HTMLDivElement>(null);
	const composer = useRef<HTMLDivElement>(null);
	const menuPanel = useRef<HTMLFieldSetElement>(null);
	const [menuScope, setMenuScope] = useState<string>();
	const menu = menuScope === scope;
	const hasMenuExtras = Boolean(onMeeting || visitRelay);
	if (menuScope !== undefined && !menu) setMenuScope(undefined);
	const [voiceScope, setVoiceScope] = useState<string | null>(null);
	const microphonePreparation = useRef<Promise<void> | undefined>(undefined);
	const [voiceSendingScope, setVoiceSendingScope] = useState<string | null>(null);
	const voiceNotice = useComposerNotice(scope, "speech");
	const [micError, setMicError] = useState<string>();
	const clearMicError = useCallback(() => setMicError(undefined), []);
	const reportVoice = (message: string) => {
		// An unavailable permission needs a local explanation until the user moves on.
		const permission = message === "chat.microphoneDenied" || message === "chat.voiceUnsupported";
		if (permission) haptic("error");
		setMicError(permission ? message : undefined);
		voiceNotice(permission ? undefined : message);
	};
	useEffect(() => {
		const root = addMenu.current;
		if (!menu || !root) return;
		const outsideEvent = mobilePicker ? "click" : "pointerdown";
		const dismiss = (event: Event) => {
			const path = event.composedPath();
			if (!path.includes(root) && (!menuPanel.current || !path.includes(menuPanel.current))) setMenuScope(undefined);
		};
		root.ownerDocument.addEventListener(outsideEvent, dismiss, true);
		return () => root.ownerDocument.removeEventListener(outsideEvent, dismiss, true);
	}, [menu, mobilePicker]);
	const [dragging, setDragging] = useState(false);
	const dragDepth = useRef(0);
	const consumeEdit = useTextareaEdit(input, scope);
	const completion = useComposerCompletion({
		input,
		text: draft,
		scope,
		items: completionItems,
		selectedIds: selectedSkillIds,
		blocked: disabled || readOnly,
		onAccept: (text, marker, edit) => {
			interrupt();
			onAcceptCompletion?.(text, marker, edit);
		},
		onCommand: (text, edit) => {
			interrupt();
			setDraft(text, edit);
			onCompact?.();
		},
	});
	const editorLabel =
		inputLabel ?? (recipientName ? t("chat.composerTo", { name: recipientName }) : t("chat.composerPlaceholder"));
	const hasContent = Boolean(draft.trim() || files.length);
	const voiceSending = voiceSendingScope === scope;
	const holdMode = mobilePicker && voiceScope === scope;
	const composingReaderRef = useRef<() => boolean>(() => false);
	const readComposing = useCallback(() => composingReaderRef.current(), []);
	const editor = useComposerEditor(input, draft, mobilePicker, scope, holdMode, readComposing);
	const attachmentPending = Boolean(pickedFiles?.failed || pickedFiles?.busy || pickedFiles?.ready === false);
	const voiceUnavailable = attachmentPending || disabled || readOnly || microphoneOccupied || !onSendVoice;
	const markSendRef = useRef<(text: string) => void>(() => {});
	const {
		voice,
		active: voiceActive,
		interrupt,
		startVoice,
		pauseVoice,
		send,
		latestDraft,
		selectionMoved,
	} = useComposerVoice({
		conversationId: speech?.conversationId,
		scope,
		draft,
		onDraftChange: setDraft,
		onSend: () => {
			if (mcp.intercept(draft)) {
				setDraft("");
				return;
			}
			if (input.current && mcp.intercept(input.current.value)) {
				input.current.value = draft;
				return;
			}
			markSendRef.current(latestDraft.current);
			onSend();
		},
		onError: reportVoice,
		editor: input,
		sending,
		disabled: disabled || attachmentPending,
		canSend: !disabled && hasContent,
		hasFiles: files.length > 0,
		microphoneOccupied,
		onActivityChange: mobilePicker ? undefined : onVoiceActivityChange,
	});
	const filePicker = useFilePicker({
		scope,
		mobile: mobilePicker,
		pickedFiles,
		onFiles: addDraftFiles,
		interrupt,
	});
	const iosAttachments = useIosComposerAttachments({
		scope,
		mobile: mobilePicker,
		enabled: !disabled && !readOnly && !sending && !attachmentPending,
		direct: Boolean(pickedFiles),
		limit: pickedFiles ? CHAT_ATTACHMENT_LIMIT : Math.max(0, CHAT_ATTACHMENT_LIMIT - files.length),
		draftLimit: Math.max(0, CHAT_ATTACHMENT_LIMIT - files.length),
		addButton: addMenu,
		onFiles: (selected, original, draftOnly) => {
			interrupt();
			if (pickedFiles && !draftOnly) pickedFiles.send(selected, original);
			else addDraftFiles(selected);
		},
	});
	useEffect(() => {
		if (error) haptic("error");
	}, [error]);
	const attachmentMenu =
		!iosAttachments.iphone && menu ? (
			<ComposerAttachmentMenu
				panel={menuPanel}
				mobile={mobilePicker}
				direct={Boolean(mobilePicker && pickedFiles)}
				onImages={mobilePicker ? () => filePicker.open(imagePicker.current) : undefined}
				onCamera={mobilePicker ? () => filePicker.open(cameraPicker.current) : undefined}
				onFiles={() => filePicker.open(picker.current)}
				onMeeting={onMeeting}
				relay={visitRelay?.action}
				onClose={() => setMenuScope(undefined)}
			/>
		) : null;
	const view = deriveComposerViewState({
		mobilePicker,
		voiceScope,
		scope,
		hasModelPicker: Boolean(modelPicker),
		filesCount: files.length,
		multiline: editor.multiline,
		fullscreen: editor.fullscreen,
		sendOnEnter,
		voiceActive,
		hasContent,
		voiceUnavailable,
		menuOpen: menu,
		iosAttachmentsBusy: iosAttachments.busy,
		iosAttachmentsOpen: iosAttachments.open,
		attachmentPending,
		hasAttachmentMenu: attachmentMenu !== null,
		sending,
		hasSendVoice: Boolean(onSendVoice),
	});
	const surface = useTextSurface({
		input,
		scope,
		draft,
		latestDraft,
		mobile: mobilePicker,
		sending,
		mobileSend: view.mobileSend,
		enterSends: view.enterSends,
		hasCompletions: completion.matches.length > 0,
		isInsertingCompletion: () => completion.inserting.current,
		onAcceptActiveCompletion: () => {
			const match = completion.matches[completion.active];
			return Boolean(match && completion.accept(match));
		},
		onCompletionKeyDown: completion.keyDown,
		onCompletionSync: completion.sync,
		onCompletionSuspend: completion.suspend,
		onCompletionClose: completion.close,
		onBeforeDraftChange: (value) => !mcp.intercept(value),
		onDraftCommit: (value) => {
			const edit = consumeEdit(latestDraft.current, value);
			latestDraft.current = value;
			if (edit) setDraft(value, edit);
			else setDraft(value);
		},
		onSend: send,
		onInterrupt: interrupt,
		onDomSync: editor.syncDraft,
		onFinishComposition: editor.finishComposition,
		onScopeOrDraftChange: clearMicError,
	});
	composingReaderRef.current = surface.isComposing;
	markSendRef.current = surface.markSend;

	useLayoutEffect(() => {
		if (!view.attachmentPanelOpen || !onAttachmentPanelChange) return;
		onAttachmentPanelChange(true);
		return () => onAttachmentPanelChange(false);
	}, [view.attachmentPanelOpen, onAttachmentPanelChange]);

	function toggleVoiceMode() {
		reportVoice("");
		if (view.holdMode) {
			flushSync(() => setVoiceScope(null));
			input.current?.focus({ preventScroll: true });
		} else {
			input.current?.blur();
			// Start the permission prompt before the press, so hold-to-talk feedback begins at once.
			const preparation = microphonePreparation.current ?? prepareIosChatMicrophone();
			microphonePreparation.current = preparation;
			void preparation?.then(() => {
				if (microphonePreparation.current === preparation) microphonePreparation.current = undefined;
			});
			setVoiceScope(scope);
		}
	}
	function addDraftFiles(selected: File[]) {
		if (selected.length) setVoiceScope(null);
		onFiles?.(selected);
	}
	async function sendVoice(...args: Parameters<NonNullable<ComposerProps["onSendVoice"]>>) {
		setVoiceSendingScope(scope);
		try {
			await onSendVoice?.(...args);
			setVoiceScope((active) => (active === scope ? null : active));
		} finally {
			setVoiceSendingScope((pending) => (pending === scope ? null : pending));
		}
	}
	function toggleAttachments() {
		const toggle = () => {
			if (iosAttachments.iphone) iosAttachments.toggle();
			else if (mobilePicker || hasMenuExtras) setMenuScope(menu ? undefined : scope);
			else picker.current?.click();
		};
		const root = composer.current;
		if (mobilePicker) input.current?.blur();
		if (!mobilePicker || view.attachmentPanelOpen || !root) return toggle();
		// Opening also removes the Bot tab bar. Move by the actual change in position.
		root.style.removeProperty("--composer-rise");
		const top = root.getBoundingClientRect().top;
		flushSync(toggle);
		root.style.setProperty("--composer-rise", `${Math.max(0, top - root.getBoundingClientRect().top)}px`);
	}
	const addControl = (
		<ComposerAddButton
			containerRef={addMenu}
			disabled={
				disabled ||
				(mobilePicker && attachmentPending) ||
				(iosAttachments.iphone && (readOnly || sending || iosAttachments.importing))
			}
			expanded={mobilePicker || hasMenuExtras ? iosAttachments.open || menu : undefined}
			menu={!mobilePicker ? attachmentMenu : null}
			onClick={toggleAttachments}
		/>
	);

	return (
		<div
			ref={composer}
			data-composer-mobile={mobilePicker || undefined}
			className="relative flex flex-col gap-[var(--spacing-2)]"
		>
			{mcp.panel}
			<ComposerAlerts cacheFailed={cacheFailed} error={error} micError={micError} onGrantMic={clearMicError} />
			<IosAttachmentSendStatus pickedFiles={pickedFiles} importing={iosAttachments.importing} disabled={disabled} />
			{visitRelay?.status}
			<fieldset
				aria-label={t("chat.attach")}
				className="min-w-0"
				onDragEnter={(event) => {
					if (isFileDrag(event) && !disabled) {
						event.preventDefault();
						dragDepth.current++;
						setDragging(true);
					}
				}}
				onDragLeave={(event) => {
					if (isFileDrag(event)) {
						dragDepth.current = Math.max(0, dragDepth.current - 1);
						if (!dragDepth.current) setDragging(false);
					}
				}}
				onDragOver={(event) => {
					if (isFileDrag(event)) event.preventDefault();
				}}
				onDrop={(event) => {
					if (!isFileDrag(event)) return;
					event.preventDefault();
					dragDepth.current = 0;
					setDragging(false);
					if (!disabled) {
						interrupt();
						addDraftFiles([...event.dataTransfer.files]);
					}
				}}
			>
				<ComposerFrame as="div" dragging={dragging}>
					<ComposerQuoteBar />
					{!editor.fullscreen ? <CompletionPopup completion={completion} /> : null}
					{files.length && !voiceSending ? (
						<ComposerFiles
							files={files}
							disabled={disabled}
							sending={sending}
							onRemove={(id) => {
								interrupt();
								onRemoveFile?.(id);
							}}
						/>
					) : null}
					{dragging ? <ComposerDropOverlay /> : null}
					<ComposerLayout as="div" expanded={view.expanded} modelPicker={view.showModel}>
						{mobilePicker ? (
							<ComposerMobileVoiceToggle
								holdMode={view.holdMode}
								disabled={iosAttachments.importing || (!view.holdMode && voiceUnavailable)}
								onToggle={toggleVoiceMode}
							/>
						) : (
							addControl
						)}
						{mobilePicker ? null : readingSource}
						<ComposerFileInputs
							files={picker}
							images={imagePicker}
							camera={mobilePicker && !iosAttachments.iphone ? cameraPicker : undefined}
							onFiles={filePicker.receive}
						/>
						<ComposerEditor
							editor={editor}
							text={draft}
							bindings={bindings}
							token={completion.token}
							hidden={view.holdMode}
							mobile={mobilePicker}
							readOnly={readOnly}
							popup={editor.fullscreen ? <CompletionPopup completion={completion} /> : null}
						>
							<textarea
								ref={input}
								readOnly={readOnly}
								defaultValue={draft}
								enterKeyHint={view.mobileSend ? "send" : undefined}
								{...surface.textareaHandlers}
								onClick={(event) => {
									if (!readOnly && !surface.isComposing() && event.currentTarget === document.activeElement)
										onEditorTap?.();
								}}
								onFocus={() => {
									iosAttachments.close();
									if (mobilePicker && !readOnly) haptic("light");
								}}
								onScroll={(event) => {
									if (editor.highlight.current) {
										editor.highlight.current.scrollTop = event.currentTarget.scrollTop;
										editor.highlight.current.scrollLeft = event.currentTarget.scrollLeft;
									}
								}}
								onPointerDown={interrupt}
								onSelect={(event) => {
									if (selectionMoved(event.currentTarget)) interrupt();
									completion.sync(event.currentTarget, surface.isComposing());
								}}
								onPaste={(event) => {
									interrupt();
									surface.clearGuards();
									const pastedText = event.clipboardData.getData("text/plain");
									if (mcp.intercept(pastedText)) {
										event.preventDefault();
										return;
									}
									if (disabled) return;
									const pastedFiles = [...event.clipboardData.files];
									if (pastedFiles.length) {
										event.preventDefault();
										addDraftFiles(pastedFiles);
										return;
									}
									if (onFiles && shouldConvertPasteToFile(pastedText) && files.length < CHAT_ATTACHMENT_LIMIT) {
										event.preventDefault();
										addDraftFiles([createPastedTextFile(pastedText)]);
									}
								}}
								aria-label={editorLabel}
								placeholder={placeholder ?? (mobilePicker && onSendVoice ? t("chat.holdPlaceholder") : undefined)}
								aria-description={view.textHoldAvailable ? t("chat.holdToTranscribe") : undefined}
								rows={1}
								aria-autocomplete="list"
								aria-controls={completion.token ? completion.id : undefined}
								aria-activedescendant={
									completion.token && completion.matches.length ? `${completion.id}-${completion.active}` : undefined
								}
								data-empty={mobilePicker && !draft ? true : undefined}
								data-text-hold={view.textHoldAvailable || undefined}
								className="composer-text composer-text-style min-h-[var(--composer-row-height)] min-w-0 w-full resize-none overflow-y-auto overscroll-none bg-transparent"
							/>
						</ComposerEditor>
						{mobilePicker && onSendVoice ? (
							<HoldToTalk
								key={scope}
								visible={view.holdMode}
								{...speech}
								textEditor={input}
								surfaceRef={editor.surface}
								disabled={view.holdDisabled}
								pendingMicrophonePermission={() => microphonePreparation.current}
								onSend={sendVoice}
								onError={reportVoice}
								onActivityChange={onVoiceActivityChange}
							/>
						) : null}
						{!mobilePicker ? (
							<VoiceControl
								disabled={disabled || readOnly || (microphoneOccupied && !voice.isListening)}
								listening={voice.isListening}
								onStart={startVoice}
								onPause={pauseVoice}
							/>
						) : null}
						{mobilePicker ? readingSource : null}
						{mobilePicker && (!view.showSend || view.expanded) ? addControl : null}
						{view.showModel ? <div className="composer-model">{modelPicker}</div> : null}
						{view.showSend && (
							<ComposerSendButton
								disabled={
									attachmentPending || sending || voiceSending || iosAttachments.importing || (disabled && !voiceActive)
								}
								onClick={() => {
									if (!surface.isComposing()) send();
								}}
							/>
						)}
					</ComposerLayout>
				</ComposerFrame>
			</fieldset>
			{sending && onCancelSend ? (
				<Button variant="link" size="sm" className="self-end" onClick={onCancelSend}>
					{t("chat.stopSend")}
				</Button>
			) : null}
			{view.showAttachmentGrid ? attachmentMenu : null}
			{iosAttachments.open ? (
				<IosComposerAttachmentPanel
					key={scope}
					picker={iosAttachments}
					onMeeting={onMeeting}
					relay={visitRelay?.action}
				/>
			) : null}
			{commandStatus}
		</div>
	);
}
