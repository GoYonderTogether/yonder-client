import { ComposerFrame, ComposerLayout } from "@yonder/chat-presentation";
import { Button } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { ArrowUp, Keyboard, Mic, Plus, TriangleAlert } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { useMcpPaste } from "../features/me/connectors/mcp-chat.tsx";
import { StorageLimitNotice } from "../features/me/index.ts";
import { haptic } from "../lib/haptics.ts";
import { prepareIosChatMicrophone } from "../lib/ios-chat-microphone.ts";
import { CompletionPopup } from "./completion/completion-popup.tsx";
import { useComposerCompletion } from "./completion/use-composer-completion.ts";
import { useTextareaEdit } from "./completion/use-textarea-edit.ts";
import { ComposerAttachmentMenu, ComposerFileInputs } from "./composer-attachment-menu.tsx";
import { ComposerEditor, useComposerEditor } from "./composer-editor.tsx";
import { ComposerFiles } from "./composer-files.tsx";
import {
	IosAttachmentSendStatus,
	IosComposerAttachmentPanel,
	useIosComposerAttachments,
} from "./composer-ios-attachments.tsx";
import { CHAT_ATTACHMENT_LIMIT, createPastedTextFile, shouldConvertPasteToFile } from "./draft-file.ts";
import { isFileDrag } from "./file-drop-zone.tsx";
import { HoldToTalk } from "./hold-to-talk.tsx";
import { useComposerNotice } from "./use-composer-notice.ts";
import { useComposerVoice } from "./use-composer-voice.ts";
import { MicrophoneRecovery, VoiceControl } from "./voice-control.tsx";
import "./composer.css";
import "./composer-voice.css";
import { useFilePicker } from "./composer-file-picker.ts";
import type { ComposerProps } from "./composer-props.ts";
import { ComposerQuoteBar } from "./composer-quote.tsx";

const toolIcon = {
	className: "icon-scaled",
	size: ICON_SIZE.md,
	strokeWidth: ICON_STROKE.normal,
	"aria-hidden": true,
} as const;

function isSameDraftText(value: string, expected: string) {
	return value === expected || (Boolean(expected.trim()) && value.trim() === expected.trim());
}

function resetIosIme() {
	(
		window as unknown as {
			webkit?: { messageHandlers?: { yonderImeReset?: { postMessage: (value: null) => void } } };
		}
	).webkit?.messageHandlers?.yonderImeReset?.postMessage(null);
}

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
	const composing = useRef<false | "input" | "composition">(false);
	const sentSnapshot = useRef<{ scope: string; text: string; at: number } | null>(null);
	const lastCleared = useRef<{ scope: string; text: string; at: number } | null>(null);
	// A mobile IME may change the live value before dispatching input. React's controlled
	// restore on an unrelated render would replace that marked text and move the caret.
	const previous = useRef({ scope, draft });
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
	const editor = useComposerEditor(input, draft, mobilePicker, scope, holdMode);
	const attachmentPending = Boolean(pickedFiles?.failed || pickedFiles?.busy || pickedFiles?.ready === false);
	const voiceUnavailable = attachmentPending || disabled || readOnly || microphoneOccupied || !onSendVoice;
	const showModel = !holdMode && Boolean(modelPicker);
	const expanded = showModel || (!holdMode && (files.length > 0 || (mobilePicker && editor.multiline)));
	function toggleVoiceMode() {
		reportVoice("");
		if (holdMode) {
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
	function addDraftFiles(files: File[]) {
		if (files.length) setVoiceScope(null);
		onFiles?.(files);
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
			sentSnapshot.current = { scope, text: latestDraft.current, at: performance.now() };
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
	useLayoutEffect(() => {
		const prior = previous.current;
		previous.current = { scope, draft };
		if (prior.scope !== scope || prior.draft !== draft) setMicError(undefined);
		const field = input.current;
		if (!field) return;
		let frame = 0;
		if (prior.scope !== scope) {
			sentSnapshot.current = null;
			lastCleared.current = null;
			composing.current = false;
			delete field.dataset.composing;
			if (field.value !== draft) {
				field.value = draft;
				field.scrollTop = 0;
			}
			return;
		}
		// An IME can start after Send but before the draft clears. Keep any genuinely new native edit.
		if (draft === "" && prior.draft !== "") {
			const clearedAfterSend = Boolean(
				sentSnapshot.current &&
					sentSnapshot.current.scope === scope &&
					isSameDraftText(sentSnapshot.current.text, prior.draft),
			);
			if (field.value === "" || isSameDraftText(field.value, prior.draft)) {
				const wasComposing = Boolean(composing.current);
				composing.current = false;
				delete field.dataset.composing;
				sentSnapshot.current = null;
				if (field.value !== "") field.value = "";
				field.scrollTop = 0;
				// useComposerEditor's layout effect ran before composing was cleared; re-sync now.
				editor.syncDraft(field);
				if (clearedAfterSend) {
					lastCleared.current = { scope, text: prior.draft.trim(), at: performance.now() };
					if (field === document.activeElement) {
						if (wasComposing || mobilePicker) resetIosIme();
						try {
							field.setSelectionRange(0, 0);
						} catch {
							// Ignore non-selectable field states.
						}
					}
					frame = requestAnimationFrame(() => {
						if (
							input.current === field &&
							latestDraft.current === "" &&
							field.value &&
							isSameDraftText(field.value, prior.draft)
						) {
							composing.current = false;
							delete field.dataset.composing;
							field.value = "";
							field.scrollTop = 0;
							editor.syncDraft(field);
						}
					});
				} else {
					lastCleared.current = null;
				}
			} else if (!clearedAfterSend) {
				sentSnapshot.current = null;
				lastCleared.current = null;
			}
		} else if (!composing.current && field.value !== draft) {
			field.value = draft;
			field.scrollTop = 0;
			editor.syncDraft(field);
		}
		return () => cancelAnimationFrame(frame);
	}, [input, scope, draft, mobilePicker, latestDraft, editor.syncDraft]);
	function consumeStaleDomText(
		field: HTMLTextAreaElement,
		inputType?: string,
		source: "input" | "compositionend" | "blur" = "input",
	) {
		const ghostSource =
			source === "compositionend" ||
			source === "blur" ||
			inputType === "insertCompositionText" ||
			inputType === "insertFromComposition" ||
			Boolean(composing.current);
		if (
			inputType !== "insertFromPaste" &&
			latestDraft.current === "" &&
			lastCleared.current &&
			lastCleared.current.scope === scope &&
			performance.now() - lastCleared.current.at < 800 &&
			field.value &&
			isSameDraftText(field.value, lastCleared.current.text) &&
			(ghostSource || (inputType === "insertText" && lastCleared.current.text.length >= 2))
		) {
			composing.current = false;
			delete field.dataset.composing;
			field.value = "";
			field.scrollTop = 0;
			editor.syncDraft(field);
			return true;
		}
		if (
			sentSnapshot.current &&
			sentSnapshot.current.scope === scope &&
			(sending || performance.now() - sentSnapshot.current.at < 500) &&
			field.value !== sentSnapshot.current.text &&
			field.value.replace(/[\r\n]+$/, "") === sentSnapshot.current.text
		) {
			field.value = sentSnapshot.current.text;
			return true;
		}
		if (
			source === "input" &&
			(inputType === "deleteContentBackward" || inputType === "deleteContentForward" || inputType === "deleteByCut")
		) {
			sentSnapshot.current = null;
			lastCleared.current = null;
		}
		return false;
	}
	function updateDraft(field: HTMLTextAreaElement) {
		if (mcp.intercept(field.value)) {
			field.value = latestDraft.current;
			return;
		}
		if (field.value && !isSameDraftText(field.value, lastCleared.current?.text ?? "")) {
			lastCleared.current = null;
			sentSnapshot.current = null;
		}
		const edit = consumeEdit(latestDraft.current, field.value);
		latestDraft.current = field.value;
		if (edit) setDraft(field.value, edit);
		else setDraft(field.value);
	}
	function startComposition(field: HTMLTextAreaElement, source: "input" | "composition") {
		interrupt();
		composing.current = source;
		field.dataset.composing = "true";
		completion.suspend();
	}
	function finishComposition(field: HTMLTextAreaElement) {
		if (!composing.current) return;
		composing.current = false;
		delete field.dataset.composing;
		// Some keyboards deliver the committed value at compositionend or blur without a final input.
		if (field.value !== latestDraft.current) updateDraft(field);
		editor.finishComposition(field);
	}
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
	const enterSends = sendOnEnter && !editor.fullscreen;
	const mobileSend = mobilePicker && enterSends;
	const allowNativeEnter = useRef(false);
	// Some software keyboards request a line break without an Enter keydown.
	const beforeInput = useEffectEvent((event: InputEvent) => {
		if (composing.current === "input" && event.isComposing === false && input.current) {
			finishComposition(input.current);
		}
		if (
			!event.cancelable ||
			event.defaultPrevented ||
			event.isComposing ||
			composing.current ||
			allowNativeEnter.current
		)
			return;
		const isNewline =
			event.inputType === "insertLineBreak" ||
			event.inputType === "insertParagraph" ||
			(event.inputType === "insertText" && (event.data === "\n" || event.data === "\r\n"));
		if (!isNewline) return;
		event.preventDefault();
		const match = completion.matches[completion.active];
		if (match && completion.accept(match)) return;
		send();
	});
	useLayoutEffect(() => {
		const field = input.current;
		if (!mobileSend || !field) return;
		const handleInput = (event: InputEvent) => beforeInput(event);
		field.addEventListener("beforeinput", handleInput);
		return () => field.removeEventListener("beforeinput", handleInput);
	}, [input, mobileSend]);

	const showSend = !holdMode && (voiceActive || files.length > 0 || (hasContent && !mobileSend));
	const holdDisabled = voiceUnavailable || menu || iosAttachments.busy || sending;
	const textHoldAvailable = Boolean(mobilePicker && onSendVoice && !holdMode && !holdDisabled);
	const showAttachmentGrid = mobilePicker && !attachmentPending && attachmentMenu !== null;
	const attachmentPanelOpen = iosAttachments.open || showAttachmentGrid;
	useLayoutEffect(() => {
		if (!attachmentPanelOpen || !onAttachmentPanelChange) return;
		onAttachmentPanelChange(true);
		return () => onAttachmentPanelChange(false);
	}, [attachmentPanelOpen, onAttachmentPanelChange]);
	function toggleAttachments() {
		const toggle = () => {
			if (iosAttachments.iphone) iosAttachments.toggle();
			else if (mobilePicker || hasMenuExtras) setMenuScope(menu ? undefined : scope);
			else picker.current?.click();
		};
		const root = composer.current;
		if (mobilePicker) input.current?.blur();
		if (!mobilePicker || attachmentPanelOpen || !root) return toggle();
		// Opening also removes the Bot tab bar. Move by the actual change in position.
		root.style.removeProperty("--composer-rise");
		const top = root.getBoundingClientRect().top;
		flushSync(toggle);
		root.style.setProperty("--composer-rise", `${Math.max(0, top - root.getBoundingClientRect().top)}px`);
	}
	const addControl = (
		<div ref={addMenu} className="composer-add">
			<button
				type="button"
				className="composer-tool"
				disabled={
					disabled ||
					(mobilePicker && attachmentPending) ||
					(iosAttachments.iphone && (readOnly || sending || iosAttachments.importing))
				}
				aria-label={t("chat.attach")}
				aria-expanded={mobilePicker || hasMenuExtras ? iosAttachments.open || menu : undefined}
				onClick={toggleAttachments}
			>
				<Plus {...toolIcon} />
			</button>
			{!mobilePicker ? attachmentMenu : null}
		</div>
	);

	return (
		<div
			ref={composer}
			data-composer-mobile={mobilePicker || undefined}
			className="relative flex flex-col gap-[var(--spacing-2)]"
		>
			{mcp.panel}
			{[cacheFailed && "chat.cacheFailed", error, micError].map(
				(message) =>
					message && (
						<p
							key={message}
							role="alert"
							className="flex items-start gap-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]"
						>
							<TriangleAlert size={16} aria-hidden="true" className="shrink-0 text-[var(--color-danger)]" />
							{message === "chat.storageFull" ? <StorageLimitNotice /> : t(message)}
							{message === "chat.microphoneDenied" && <MicrophoneRecovery onGrant={() => setMicError(undefined)} />}
						</p>
					),
			)}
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
					{dragging ? (
						<div className="composer-drop-hint" role="status">
							<Plus size={ICON_SIZE.lg} strokeWidth={ICON_STROKE.normal} aria-hidden="true" />
							{t("chat.dropFiles")}
						</div>
					) : null}
					<ComposerLayout as="div" expanded={expanded} modelPicker={showModel}>
						{mobilePicker ? (
							<button
								type="button"
								className="composer-tool composer-mobile-toggle"
								aria-label={t(holdMode ? "chat.textInput" : "chat.voiceInput")}
								disabled={iosAttachments.importing || (!holdMode && voiceUnavailable)}
								onClick={toggleVoiceMode}
							>
								{holdMode ? <Keyboard {...toolIcon} /> : <Mic {...toolIcon} />}
							</button>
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
							hidden={holdMode}
							mobile={mobilePicker}
							readOnly={readOnly}
							popup={editor.fullscreen ? <CompletionPopup completion={completion} /> : null}
						>
							<textarea
								ref={input}
								readOnly={readOnly}
								defaultValue={draft}
								enterKeyHint={mobileSend ? "send" : undefined}
								onInputCapture={(event) => {
									// Some keyboards only mark InputEvents. A same-value commit skips React onChange.
									const { isComposing, inputType } = event.nativeEvent as InputEvent;
									if (consumeStaleDomText(event.currentTarget, inputType)) return;
									if (isComposing && !composing.current) startComposition(event.currentTarget, "input");
									if (isComposing === false && composing.current === "input") {
										finishComposition(event.currentTarget);
										completion.sync(event.currentTarget);
									}
								}}
								onChange={(event) => {
									if (consumeStaleDomText(event.currentTarget, (event.nativeEvent as InputEvent).inputType)) return;
									if (completion.inserting.current || event.currentTarget.value === latestDraft.current) return;
									interrupt();
									updateDraft(event.currentTarget);
									completion.sync(event.currentTarget, Boolean(composing.current));
								}}
								onClick={(event) => {
									if (!readOnly && !composing.current && event.currentTarget === document.activeElement)
										onEditorTap?.();
								}}
								onFocus={() => {
									iosAttachments.close();
									if (mobilePicker && !readOnly) haptic("light");
								}}
								onBlur={(event) => {
									allowNativeEnter.current = false;
									finishComposition(event.currentTarget);
									consumeStaleDomText(event.currentTarget, undefined, "blur");
									completion.close();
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
									completion.sync(event.currentTarget, Boolean(composing.current));
								}}
								onPaste={(event) => {
									interrupt();
									lastCleared.current = null;
									sentSnapshot.current = null;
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
								aria-description={textHoldAvailable ? t("chat.holdToTranscribe") : undefined}
								rows={1}
								aria-autocomplete="list"
								aria-controls={completion.token ? completion.id : undefined}
								aria-activedescendant={
									completion.token && completion.matches.length ? `${completion.id}-${completion.active}` : undefined
								}
								onCompositionStart={(event) => startComposition(event.currentTarget, "composition")}
								onCompositionEnd={(event) => {
									if (consumeStaleDomText(event.currentTarget, undefined, "compositionend")) return;
									if (!composing.current) return;
									finishComposition(event.currentTarget);
									completion.sync(event.currentTarget);
								}}
								onKeyUp={() => {
									allowNativeEnter.current = false;
								}}
								onKeyDown={(event) => {
									if (
										composing.current === "input" &&
										!event.nativeEvent.isComposing &&
										event.nativeEvent.keyCode !== 229
									) {
										finishComposition(event.currentTarget);
									}
									const confirming =
										composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
									allowNativeEnter.current = event.key === "Enter" && (event.shiftKey || !!confirming);
									// Legacy WebKit can fire compositionend before the confirming keydown, which still has keyCode 229.
									if (confirming) {
										interrupt();
										return;
									}
									const enter = event.key === "Enter" && !event.shiftKey;
									if (event.repeat && enter && (enterSends || completion.matches.length > 0)) {
										event.preventDefault();
										return;
									}
									if (completion.keyDown(event)) return;
									if (!enter || !enterSends) {
										interrupt();
										return;
									}
									event.preventDefault();
									send();
								}}
								data-empty={mobilePicker && !draft ? true : undefined}
								data-text-hold={textHoldAvailable || undefined}
								className="composer-text composer-text-style min-h-[var(--composer-row-height)] min-w-0 w-full resize-none overflow-y-auto overscroll-none bg-transparent"
							/>
						</ComposerEditor>
						{mobilePicker && onSendVoice ? (
							<HoldToTalk
								key={scope}
								visible={holdMode}
								{...speech}
								textEditor={input}
								disabled={holdDisabled}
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
						{mobilePicker && (!showSend || expanded) ? addControl : null}
						{showModel ? <div className="composer-model">{modelPicker}</div> : null}
						{showSend && (
							<button
								type="button"
								disabled={
									attachmentPending || sending || voiceSending || iosAttachments.importing || (disabled && !voiceActive)
								}
								onClick={() => {
									if (!composing.current) send();
								}}
								aria-label={t("chat.disabledSend")}
								className="composer-send flex size-[var(--composer-button-size)] shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-on-accent)] transition-colors hover:bg-[var(--color-accent-hover)] focus-visible:bg-[var(--color-accent-hover)] focus-visible:outline-current focus-visible:-outline-offset-4 disabled:cursor-not-allowed disabled:bg-[var(--color-bg-subtle)] disabled:text-[var(--color-text-tertiary)]"
							>
								<ArrowUp {...toolIcon} />
							</button>
						)}
					</ComposerLayout>
				</ComposerFrame>
			</fieldset>
			{sending && onCancelSend ? (
				<Button variant="link" size="sm" className="self-end" onClick={onCancelSend}>
					{t("chat.stopSend")}
				</Button>
			) : null}
			{showAttachmentGrid ? attachmentMenu : null}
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
