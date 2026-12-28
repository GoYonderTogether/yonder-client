import type { Endpoints } from "@yonder/api-client";
import { type RefObject, useLayoutEffect, useRef } from "react";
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
}) {
	const { t } = useTranslation();
	const voice = useChatVoiceCapture({
		visible: visible && !disabled,
		pendingPermission: pendingMicrophonePermission,
		onError,
		onActivityChange,
		openVoiceSocket: transcription?.openVoiceSocket,
		conversationId,
	});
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
	const { button, cancelling } = useHoldGesture(textEditor, visible, disabled || transcribing, held, {
		start: voice.start,
		cancel: voice.cancel,
		finish: () => void voice.finish(onSend),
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
