import { Button, IconButton } from "@yonder/ui-components";
import { useData } from "@yonder/ui-data";
import { Pause, Play, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { pcm16WavHeader } from "../lib/browser-meeting-wav.ts";
import { type ChatVoice, voiceDuration } from "../lib/chat-voice.ts";
import { replayVoice } from "../lib/replay-voice.ts";

function clock(ms: number) {
	const total = Math.floor(ms / 1000);
	return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function VoiceDraft({
	recording,
	conversationId,
	busy,
	failed,
	disabled,
	hasBot,
	send,
	discard,
	edit,
}: {
	recording: ChatVoice;
	conversationId?: string | undefined;
	busy: boolean;
	failed: boolean;
	disabled: boolean;
	hasBot: boolean;
	send: (() => void) | undefined;
	discard: () => void;
	edit: (text: string) => void;
}) {
	const { t } = useTranslation();
	const { api } = useData();
	const player = useRef<HTMLAudioElement>(null);
	const request = useRef<AbortController | null>(null);
	const [playing, setPlaying] = useState(false);
	const [playbackError, setPlaybackError] = useState(false);
	const [elapsed, setElapsed] = useState(0);
	const [state, setState] = useState<"idle" | "confirm" | "transcribing" | "failed">("idle");
	const duration = voiceDuration(recording);

	useEffect(() => {
		const audio = player.current;
		return () => {
			request.current?.abort();
			if (audio?.src) {
				audio.pause();
				URL.revokeObjectURL(audio.src);
			}
		};
	}, []);

	function preview() {
		const audio = player.current;
		if (!audio) return;
		if (!audio.paused) return audio.pause();
		if (!audio.src) {
			const pcm = new Blob(recording.parts);
			audio.src = URL.createObjectURL(new Blob([pcm16WavHeader(pcm.size), pcm], { type: "audio/wav" }));
		}
		setPlaybackError(false);
		void audio.play().catch(() => setPlaybackError(true));
	}

	async function transcribe() {
		if (request.current) return;
		const controller = new AbortController();
		request.current = controller;
		setState("transcribing");
		try {
			const text = await replayVoice(
				new Blob(recording.parts),
				api.openVoiceSocket,
				controller.signal,
				undefined,
				conversationId,
			);
			controller.signal.throwIfAborted();
			if (!text.trim()) throw new Error("speech_no_text");
			edit(text.trim());
		} catch {
			if (!controller.signal.aborted) setState("failed");
		} finally {
			request.current = null;
		}
	}

	const status = {
		idle: failed ? "chat.voiceSendFailed" : recording.audioOnly ? "chat.voiceDraft" : "chat.voiceUnsent",
		confirm: "chat.voiceDraftConfirm",
		transcribing: duration >= 60000 ? "chat.voiceProcessing" : "chat.transcribing",
		failed: "chat.voiceDraftFailed",
	} as const;
	const label = busy
		? "chat.voiceDraftUploading"
		: playbackError && state === "idle"
			? "chat.voicePlaybackFailed"
			: status[state];
	return (
		<div className="mx-[var(--spacing-3)] mb-[var(--spacing-2)] flex min-w-0 flex-col gap-[var(--spacing-2)] rounded-[var(--radius-control)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-[var(--spacing-3)]">
			{/* biome-ignore lint/a11y/useMediaCaption: Personal recording preview before transcription. */}
			<audio
				ref={player}
				onPlaying={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				onTimeUpdate={(event) => setElapsed(event.currentTarget.currentTime * 1000)}
				onEnded={() => {
					setPlaying(false);
					setElapsed(0);
				}}
				onError={() => setPlaybackError(true)}
			/>
			<div className="flex items-center gap-[var(--spacing-2)]">
				<IconButton aria-label={t(playing ? "chat.pauseVoice" : "chat.playVoice")} onClick={preview}>
					{playing ? <Pause aria-hidden /> : <Play aria-hidden />}
				</IconButton>
				<span className="text-caption tabular-nums">
					{elapsed > 0 ? `${clock(elapsed)} / ` : ""}
					{clock(Math.max(1000, duration))}
				</span>
				<span role="status" className="min-w-0 flex-1 text-end text-caption text-[var(--color-text-secondary)]">
					{t(label)}
				</span>
			</div>
			{!busy && (
				<div className="flex flex-wrap items-center justify-end gap-[var(--spacing-2)]">
					{state === "confirm" ? (
						<>
							<Button size="sm" onClick={() => setState("idle")}>
								{t("app.cancel")}
							</Button>
							<Button variant="destructive" size="sm" onClick={discard}>
								{t("chat.voiceDraftDiscard")}
							</Button>
						</>
					) : state === "transcribing" ? (
						<Button
							size="sm"
							onClick={() => {
								request.current?.abort();
								setState("idle");
							}}
						>
							{t("app.cancel")}
						</Button>
					) : (
						<>
							<IconButton
								size="sm"
								className="me-auto"
								aria-label={t("chat.voiceDraftDiscard")}
								onClick={() => setState("confirm")}
							>
								<Trash2 aria-hidden />
							</IconButton>
							<Button size="sm" disabled={disabled} onClick={() => void transcribe()}>
								{t(state === "failed" ? "chat.retryVoiceTranscription" : "chat.voiceDraftConvert")}
							</Button>
							{send && (
								<Button variant="primary" size="sm" disabled={disabled} onClick={send}>
									{t(failed ? "composerAttachments.resend" : hasBot ? "chat.voiceDraftSend" : "chat.sendOriginalVoice")}
								</Button>
							)}
						</>
					)}
				</div>
			)}
		</div>
	);
}
