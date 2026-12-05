import type { Endpoints } from "@yonder/api-client";
import { type ReactNode, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChatVoice } from "../lib/chat-voice.ts";
import { haptic } from "../lib/haptics.ts";
import { replayVoice } from "../lib/replay-voice.ts";
import { useChatVoiceCapture } from "./use-chat-voice-capture.ts";

type Gesture = "send" | "cancel" | "text";
type Press = { id: number | string; x: number; y: number };
const HORIZONTAL_GESTURE = 56;

function gesture(press: Press, x: number, y: number): Gesture {
	const dx = x - press.x;
	if (dx <= -HORIZONTAL_GESTURE) return "cancel";
	if (dx >= HORIZONTAL_GESTURE) return "text";
	if (y <= press.y - 44) return "cancel";
	return "send";
}

function timeLabel(duration: number) {
	const seconds = Math.floor(duration / 1000);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function RecordingAction({
	disabled,
	onAction,
	children,
}: {
	disabled?: boolean | undefined;
	onAction: () => void;
	children: ReactNode;
}) {
	const pressed = useRef(false);
	return (
		<button
			type="button"
			disabled={disabled}
			onPointerDown={() => {
				pressed.current = true;
			}}
			onPointerCancel={() => {
				pressed.current = false;
			}}
			onClick={(event) => {
				// Locking can reveal this button under the held finger. A fresh tap or keyboard activation is required.
				const activate = event.detail === 0 || pressed.current;
				pressed.current = false;
				if (activate) onAction();
			}}
		>
			{children}
		</button>
	);
}

export function HoldToTalk({
	scope,
	visible,
	disabled,
	pendingMicrophonePermission,
	onSend,
	onText,
	onError,
	onActivityChange,
	knownNonce,
	transcription,
	onRestore,
}: {
	scope: string;
	visible: boolean;
	disabled: boolean;
	pendingMicrophonePermission: () => Promise<void> | undefined;
	onSend: (recording: ChatVoice, signal: AbortSignal) => Promise<unknown>;
	onText: (text: string) => void;
	onError: (error: string) => void;
	onActivityChange?: ((active: boolean) => void) | undefined;
	transcription?: Pick<Endpoints, "openVoiceSocket"> | undefined;
	knownNonce?: ((nonce: string) => boolean) | undefined;
	onRestore: () => void;
}) {
	const { t } = useTranslation();
	const voice = useChatVoiceCapture({
		scope,
		pendingPermission: pendingMicrophonePermission,
		onError,
		onActivityChange,
		knownNonce,
		openVoiceSocket: transcription?.openVoiceSocket,
	});
	const press = useRef<Press | null>(null);
	const [direction, setDirection] = useState<Gesture>("send");
	const recordingLabel = useRef<HTMLSpanElement>(null);
	const held = voice.phase === "starting" || voice.phase === "held";
	const recording = voice.phase === "held";
	const cancelling = held && direction === "cancel";
	const wasRecording = useRef(false);
	const wasCancelling = useRef(false);
	// Vibrate on actual capture start and when crossing the cancel boundary.
	useLayoutEffect(() => {
		if (recording && !wasRecording.current) haptic("medium");
		if (held && cancelling !== wasCancelling.current) haptic("selection");
		wasRecording.current = recording;
		wasCancelling.current = cancelling;
	}, [held, recording, cancelling]);
	const finishing = voice.phase === "sending" || voice.phase === "transcribing";
	const transcribing = voice.phase === "transcribing";
	const locked = voice.phase === "locked";
	const saved = voice.phase === "saved";
	const restore = useRef(onRestore);
	restore.current = onRestore;
	const wasSaved = useRef(false);
	useLayoutEffect(() => {
		if (saved && !wasSaved.current) restore.current();
		wasSaved.current = saved;
	}, [saved]);

	async function transcribe(recording: ChatVoice, signal: AbortSignal, liveText?: string) {
		if (!transcription) throw new Error("voice_text_unavailable");
		const text = liveText ?? (await replayVoice(new Blob(recording.parts), transcription.openVoiceSocket, signal));
		signal.throwIfAborted();
		if (!text) throw new Error("voice_text_empty");
		onText(text);
	}

	function cancelPress() {
		if (!press.current) return;
		press.current = null;
		if (!voice.isLocked()) voice.cancel();
	}

	function release(id: Press["id"], action: Gesture = "send") {
		if (press.current?.id !== id) return;
		press.current = null;
		if (voice.isLocked()) return;
		if (action === "cancel") voice.cancel();
		else void voice.finish(action === "text" ? transcribe : onSend, action === "text" ? "text" : "send");
	}

	const cancelWhenDisabled = useEffectEvent(cancelPress);
	useLayoutEffect(() => {
		if (disabled && held) cancelWhenDisabled();
	}, [disabled, held]);

	let hint = "";
	if (cancelling) hint = t("chat.releaseToCancel");
	else if (transcribing) hint = t("chat.transcribing");
	else if (voice.phase === "starting") hint = t("chat.startingRecording");
	else if (recording) hint = t(direction === "text" ? "chat.releaseToText" : "chat.voiceHoldActions");
	const textPreview = direction === "text" || transcribing ? voice.preview : "";
	return (
		<>
			<span role="status" className="sr-only">
				{locked ? t("chat.voiceLocked") : hint}
			</span>
			{held || transcribing ? (
				<div className="composer-recording" data-cancel={cancelling || undefined} aria-hidden="true">
					<div className="composer-recording-line">
						{recording ? (
							<span className="composer-voice-duration" data-live>
								{timeLabel(voice.duration)}
							</span>
						) : null}
						<span className="composer-recording-label" ref={recordingLabel}>
							{hint}
						</span>
					</div>
					{textPreview ? <div className="composer-recording-transcript">{textPreview}</div> : null}
				</div>
			) : null}
			{locked || saved ? (
				<fieldset className="composer-voice-actions" aria-label={t(saved ? "chat.voiceRecovered" : "chat.voiceLocked")}>
					<span className="composer-voice-duration" data-live={locked || undefined}>
						{timeLabel(voice.duration)}
					</span>
					<RecordingAction onAction={voice.cancel}>{t("app.cancel")}</RecordingAction>
					{voice.sendingRetry ? null : saved && !voice.atLimit ? (
						<RecordingAction disabled={disabled} onAction={() => void voice.start(true)}>
							{t("chat.voiceResume")}
						</RecordingAction>
					) : (
						<RecordingAction disabled={disabled} onAction={() => void voice.finish(transcribe, "text")}>
							{t("chat.voiceToText")}
						</RecordingAction>
					)}
					<RecordingAction
						disabled={disabled || (locked && !voice.hasAudio())}
						onAction={() => void voice.finish(onSend)}
					>
						{t(voice.sendingRetry ? "app.retry" : "chat.voiceSend")}
					</RecordingAction>
				</fieldset>
			) : null}
			{visible && !saved && (
				<button
					type="button"
					aria-label={t("chat.holdToTalk")}
					aria-busy={voice.phase === "starting" || finishing || undefined}
					tabIndex={locked ? -1 : undefined}
					className="composer-hold-to-talk"
					data-held={held || undefined}
					data-locked={locked || undefined}
					disabled={disabled || finishing || voice.phase === "loading"}
					onContextMenu={(event) => event.preventDefault()}
					onPointerDown={(event) => {
						if (event.isPrimary === false || event.button !== 0 || voice.phase !== "idle") return;
						event.currentTarget.setPointerCapture(event.pointerId);
						press.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
						setDirection("send");
						void voice.start();
					}}
					onPointerMove={(event) => {
						const active = press.current;
						if (!active || active.id !== event.pointerId || voice.isLocked()) return;
						const progress = Math.max(-1, Math.min(1, (event.clientX - active.x) / HORIZONTAL_GESTURE));
						recordingLabel.current?.style.setProperty("--recording-hint-progress", String(progress));
						setDirection(gesture(active, event.clientX, event.clientY));
					}}
					onPointerUp={(event) => {
						const active = press.current;
						if (active) release(event.pointerId, gesture(active, event.clientX, event.clientY));
					}}
					onPointerCancel={(event) => {
						if (press.current?.id === event.pointerId) cancelPress();
					}}
					onLostPointerCapture={(event) => {
						if (press.current?.id === event.pointerId) cancelPress();
					}}
					onBlur={cancelPress}
					onKeyDown={(event) => {
						if (event.key === "Escape") {
							press.current = null;
							voice.cancel();
						}
						if (event.key !== " " && event.key !== "Enter") return;
						event.preventDefault();
						if (!event.repeat && voice.phase === "idle") {
							press.current = { id: event.key, x: 0, y: 0 };
							setDirection("send");
							void voice.start();
						}
					}}
					onKeyUp={(event) => {
						if (event.key !== " " && event.key !== "Enter") return;
						event.preventDefault();
						release(event.key);
					}}
					onClick={(event) => {
						if (event.detail !== 0) return;
						if (press.current?.id === "assistive") release("assistive");
						else if (voice.phase === "idle") {
							press.current = { id: "assistive", x: 0, y: 0 };
							setDirection("send");
							void voice.start();
						}
					}}
				>
					<span className="truncate">{t("chat.holdToTalk")}</span>
				</button>
			)}
		</>
	);
}
