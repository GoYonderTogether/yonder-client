import type { Endpoints } from "@yonder/api-client";
import { type RefObject, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { chatRecordingHaptics, haptic } from "../lib/haptics.ts";
import type { ComposerProps } from "./composer-props.ts";
import { useChatVoiceCapture } from "./use-chat-voice-capture.ts";
import { useHoldGesture } from "./use-hold-gesture.ts";

const bars = Array.from({ length: 55 }, (_, n) => n);

export function HoldToTalk({
	visible,
	disabled,
	pendingMicrophonePermission,
	conversationId,
	onSend,
	onError,
	onActivityChange,
	transcription,
	textEditor,
	surfaceRef,
}: {
	visible: boolean;
	conversationId?: string | undefined;
	disabled: boolean;
	pendingMicrophonePermission: () => Promise<void> | undefined;
	onSend: NonNullable<ComposerProps["onSendVoice"]>;
	onError: (error: string) => void;
	onActivityChange?: ((active: boolean) => void) | undefined;
	transcription?: Pick<Endpoints, "openVoiceSocket"> | undefined;
	textEditor: RefObject<HTMLTextAreaElement | null>;
	surfaceRef?: RefObject<HTMLElement | null> | undefined;
}) {
	const { t } = useTranslation();
	const voice = useChatVoiceCapture({
		visible: visible && !disabled,
		pendingPermission: pendingMicrophonePermission,
		onError,
		saveDraft: onSend,
		onActivityChange,
		openVoiceSocket: transcription?.openVoiceSocket,
		conversationId,
	});
	const held = voice.phase === "starting" || voice.phase === "held";
	useLayoutEffect(() => {
		if (!held) return;
		chatRecordingHaptics(true);
		return () => chatRecordingHaptics(false);
	}, [held]);
	useLayoutEffect(() => {
		// Permission and hardware startup may take longer than the gesture itself.
		if (voice.phase === "held") haptic("medium");
	}, [voice.phase]);
	useLayoutEffect(() => {
		if (voice.atLimit && held) haptic("medium");
	}, [voice.atLimit, held]);
	const transcribing = voice.phase === "transcribing";
	const { button, cancelling } = useHoldGesture(
		textEditor,
		visible,
		disabled || transcribing,
		held,
		{
			start: voice.start,
			cancel: voice.cancel,
			interrupt: voice.interrupt,
			finish: () => void voice.finish(onSend),
		},
		surfaceRef,
	);
	const hint = t(
		cancelling
			? "chat.releaseToCancel"
			: voice.phase === "starting"
				? "chat.microphoneStarting"
				: voice.atLimit
					? "chat.voiceAtLimit"
					: "chat.releaseToSend",
	);
	const fallback = voice.fallback && !voice.atLimit && !cancelling ? t("chat.voiceFallback") : "";
	return (
		<>
			<span role="status" className={transcribing ? "composer-transcribing" : "sr-only"}>
				{held ? [hint, fallback].join(" ") : transcribing ? t("chat.transcribing") : ""}
			</span>
			{held &&
				createPortal(
					<div
						className="composer-recording"
						data-cancel={cancelling || undefined}
						data-ready={voice.phase === "held" || undefined}
						aria-hidden="true"
					>
						{voice.phase === "held" && (
							<strong className="composer-recording-time">
								{Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, "0")}
							</strong>
						)}
						<span className="composer-recording-label">{hint}</span>
						{fallback && <span className="text-caption">{fallback}</span>}
						<div className="composer-recording-wave" ref={voice.wave}>
							{bars.map((n) => (
								<i key={n} />
							))}
						</div>
					</div>,
					document.body,
				)}
			{visible && (
				<button
					type="button"
					aria-label={t("chat.holdToTalk")}
					aria-busy={voice.phase === "starting" || transcribing || undefined}
					className="composer-hold-to-talk"
					data-held={held || undefined}
					ref={button}
					disabled={disabled || transcribing}
				>
					<span className="truncate">{t("chat.holdToTalk")}</span>
				</button>
			)}
		</>
	);
}
