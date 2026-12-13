import type { Endpoints } from "@yonder/api-client";
import { type ReactNode, type RefObject, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { chatRecordingHaptics, haptic } from "../lib/haptics.ts";
import { useChatVoiceCapture } from "./use-chat-voice-capture.ts";
import { useTextHold } from "./use-text-hold.ts";

type Press = { id: number | string; y: number; cancel: boolean };
const bars = Array.from({ length: 55 }, (_, n) => n);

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
				// Recovery can reveal this button under the held finger. A fresh tap or keyboard activation is required.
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
	onError,
	onActivityChange,
	knownNonce,
	transcription,
	textEditor,
	onRestore,
}: {
	scope: string;
	visible: boolean;
	disabled: boolean;
	pendingMicrophonePermission: () => Promise<void> | undefined;
	onSend: (text: string, nonce: string) => Promise<unknown>;
	onError: (error: string) => void;
	onActivityChange?: ((active: boolean) => void) | undefined;
	transcription?: Pick<Endpoints, "openVoiceSocket"> | undefined;
	knownNonce?: ((nonce: string) => boolean) | undefined;
	textEditor: RefObject<HTMLTextAreaElement | null>;
	onRestore: () => void;
}) {
	const { t } = useTranslation();
	const voice = useChatVoiceCapture({
		visible: visible && !disabled,
		scope,
		pendingPermission: pendingMicrophonePermission,
		onError,
		onActivityChange,
		knownNonce,
		openVoiceSocket: transcription?.openVoiceSocket,
	});
	const press = useRef<Press | null>(null);
	const [cancelling, setCancelling] = useState(false);
	const held = voice.phase === "starting" || voice.phase === "held";
	const pressedAt = useRef(0);
	useLayoutEffect(() => {
		if (!held) return;
		pressedAt.current = performance.now();
		chatRecordingHaptics(true);
		haptic("medium");
		return () => chatRecordingHaptics(false);
	}, [held]);
	useLayoutEffect(() => {
		// A slow OS grant needs a separate ready cue. Fast starts feel like one press.
		if (voice.phase === "held" && performance.now() - pressedAt.current > 300) haptic("light");
	}, [voice.phase]);
	const transcribing = voice.phase === "transcribing";
	const saved = voice.phase === "saved";
	const restore = useRef(onRestore);
	restore.current = onRestore;
	const wasSaved = useRef(false);
	useLayoutEffect(() => {
		if (saved && !wasSaved.current) restore.current();
		wasSaved.current = saved;
	}, [saved]);

	function start(id: Press["id"], y = 0, context?: AudioContext) {
		press.current = { id, y, cancel: false };
		setCancelling(false);
		void voice.start(context);
	}

	function cancelPress() {
		if (!press.current) return;
		press.current = null;
		if (held) voice.cancel();
	}
	function release(id: Press["id"]) {
		if (press.current?.id !== id) return;
		const cancel = press.current.cancel;
		press.current = null;
		if (!held) return;
		if (cancel || disabled) voice.cancel();
		else void voice.finish(onSend);
	}

	const cancelWhenDisabled = useEffectEvent(cancelPress);
	useLayoutEffect(() => {
		if (disabled && held) cancelWhenDisabled();
	}, [disabled, held]);

	function move(event: PointerEvent) {
		const active = press.current;
		if (active?.id !== event.pointerId) return;
		// A smaller return threshold avoids toggling as the finger hovers near the boundary.
		const next = active.y - event.clientY >= (active.cancel ? 38 : 54);
		if (next === active.cancel) return;
		active.cancel = next;
		haptic("selection");
		setCancelling(next);
	}
	function up(event: PointerEvent) {
		move(event);
		release(event.pointerId);
	}
	function cancel(event: PointerEvent) {
		if (press.current?.id === event.pointerId) cancelPress();
	}
	useTextHold(textEditor, {
		allowed: () => !visible && !disabled && voice.phase === "idle",
		start: (event, context) => start(event.pointerId, event.clientY, context),
		move,
		release: up,
		cancel,
	});
	const hint = t(cancelling ? "chat.releaseToCancel" : "chat.releaseToSend");
	return (
		<>
			<span role="status" className="sr-only">
				{held ? hint : transcribing ? t("chat.transcribing") : ""}
			</span>
			{held &&
				createPortal(
					<div
						className="composer-recording"
						data-cancel={cancelling || undefined}
						data-ready={voice.phase === "held" || undefined}
						aria-hidden="true"
					>
						<span className="composer-recording-label">{hint}</span>
						<div className="composer-recording-wave" ref={voice.wave}>
							{bars.map((n) => (
								<i key={n} />
							))}
						</div>
					</div>,
					document.body,
				)}
			{saved ? (
				<fieldset className="composer-voice-actions" aria-label={t("chat.voiceRecovered")}>
					<span className="composer-voice-duration">{timeLabel(voice.duration)}</span>
					<RecordingAction onAction={voice.cancel}>{t("app.cancel")}</RecordingAction>
					<RecordingAction disabled={disabled} onAction={() => void voice.finish(onSend)}>
						{t("chat.voiceSend")}
					</RecordingAction>
				</fieldset>
			) : null}
			{visible && !saved && (
				<button
					type="button"
					aria-label={t("chat.holdToTalk")}
					aria-busy={voice.phase === "starting" || transcribing || undefined}
					className="composer-hold-to-talk"
					data-held={held || undefined}
					disabled={disabled || transcribing || voice.phase === "loading"}
					onContextMenu={(event) => event.preventDefault()}
					onPointerDown={(event) => {
						if (event.isPrimary === false || event.button !== 0 || voice.phase !== "idle") return;
						event.currentTarget.setPointerCapture(event.pointerId);
						start(event.pointerId, event.clientY);
					}}
					onPointerMove={(event) => move(event.nativeEvent)}
					onPointerUp={(event) => up(event.nativeEvent)}
					onPointerCancel={(event) => cancel(event.nativeEvent)}
					onLostPointerCapture={(event) => cancel(event.nativeEvent)}
					onBlur={cancelPress}
					onKeyDown={(event) => {
						if (event.key === "Escape") {
							press.current = null;
							voice.cancel();
						}
						if (event.key !== " " && event.key !== "Enter") return;
						event.preventDefault();
						if (!event.repeat && voice.phase === "idle") {
							start(event.key);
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
							start("assistive");
						}
					}}
				>
					<span className="truncate">{t("chat.holdToTalk")}</span>
				</button>
			)}
		</>
	);
}
