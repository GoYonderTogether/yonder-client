import { IconButton, Spinner } from "@yonder/ui-components";
import { Square, X } from "lucide-react";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useChatVoiceCapture } from "../../app/use-chat-voice-capture.ts";
import { ListeningConversationContext } from "../../features/meetings/pending-recordings.ts";
import { voiceFiles } from "../../lib/chat-voice.ts";
import { prepareIosChatMicrophone } from "../../lib/ios-chat-microphone.ts";

const bars = Array.from({ length: 20 }, (_, n) => n);

/** Reuse the existing PCM capture without a conversation, transcript socket or send action. */
export function useRecordVoice(onClip: (file: File, replaceId?: string) => void, onError: (error: string) => void) {
	const { t } = useTranslation();
	const occupied = useContext(ListeningConversationContext);
	const replacing = useRef<string | undefined>(undefined);
	const capture = useChatVoiceCapture({
		visible: false, // Only prepare the microphone in response to an explicit tap.
		pendingPermission: prepareIosChatMicrophone,
		onError: (key) => onError(key ? t(key === "chat.voiceFailed" ? "chat.recordingFailed" : key) : ""),
	});
	const active = capture.phase !== "idle";
	const ready = capture.phase === "held";
	const start = (id?: string) => {
		if (active) return;
		if (occupied) return onError(t("records.micBusy"));
		replacing.current = id;
		void capture.start();
	};
	const stop = async () => {
		if (!ready) return;
		let kept = false;
		await capture.finish(async (clip, signal) => {
			if (signal.aborted || !("parts" in clip)) return;
			for (const file of voiceFiles(clip)) {
				onClip(file, kept ? undefined : replacing.current);
				kept = true;
			}
		});
		if (!kept) onError(t("chat.recordingFailed"));
	};
	const finishBeforeClose = () => {
		if (ready) void stop();
		else if (capture.phase === "starting") capture.cancel();
	};
	const timedStop = useEffectEvent(() => void stop());
	const [elapsed, setElapsed] = useState(0);
	useEffect(() => {
		if (!ready) return;
		const start = performance.now();
		setElapsed(0);
		const interval = setInterval(() => setElapsed(Math.floor((performance.now() - start) / 1000)), 500);
		const limit = setTimeout(timedStop, 120_000);
		return () => {
			clearInterval(interval);
			clearTimeout(limit);
		};
	}, [ready]);
	const interrupted = useEffectEvent(() => onError(t("chat.voiceInterrupted")));
	useEffect(() => {
		if (!active) return;
		const onHide = () => {
			if (document.hidden) interrupted();
		};
		document.addEventListener("visibilitychange", onHide);
		return () => document.removeEventListener("visibilitychange", onHide);
	}, [active]);
	const controls = active && (
		<div className="record-capture">
			<IconButton aria-label={t("chat.cancelRecording")} onClick={capture.cancel}>
				<X />
			</IconButton>
			{ready ? (
				<>
					<time>
						<span className="sr-only">{t("chat.recording")}</span>
						{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
					</time>
					<div className="record-wave" ref={capture.wave} aria-hidden>
						{bars.map((i) => (
							<i key={i} />
						))}
					</div>
					<button type="button" onClick={() => void stop()}>
						<Square size={14} fill="currentColor" aria-hidden />
						{t("chat.stopRecording")}
					</button>
				</>
			) : (
				<Spinner />
			)}
		</div>
	);
	return { start, active, controls, finishBeforeClose };
}
