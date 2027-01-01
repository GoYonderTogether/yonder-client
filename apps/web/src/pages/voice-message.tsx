import { voiceBubbleWidth } from "@yonder/chat-model";
import type { Attachment } from "@yonder/protocol";
import { LoaderCircle, Pause, Play, RotateCcw, Wifi } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAttachmentBlob } from "../preview/use-attachment-blob.ts";

const bars = Array.from({ length: 48 }, (_, i) => i);
type PlaybackState = "idle" | "loading" | "playing" | "paused" | "error";
type Playback = { context: AudioContext; finish: (state?: PlaybackState) => void };
let stopPreviousVoice: (() => void) | undefined;

export function VoiceMessage({
	attachment,
	additional = [],
	localParts,
	durationMs,
	self,
	showProgress = false,
}: {
	attachment: Attachment;
	additional?: Attachment[];
	localParts?: readonly Blob[];
	durationMs: number;
	self: boolean;
	showProgress?: boolean;
}) {
	const { t } = useTranslation();
	const { load, loadPart } = useAttachmentBlob(attachment);
	const [state, setState] = useState<PlaybackState>("idle");
	const [levels, setLevels] = useState<number[]>([]);
	const [elapsed, setElapsed] = useState(0);
	const playback = useRef<Playback | null>(null);
	useEffect(() => () => playback.current?.finish(), []);

	async function togglePlayback() {
		if (state === "loading") return;
		const running = playback.current;
		if (running) {
			try {
				await (state === "playing" ? running.context.suspend() : running.context.resume());
			} catch {
				running.finish("error");
			}
			return;
		}

		let context: AudioContext;
		try {
			context = new AudioContext();
		} catch {
			setState("error");
			return;
		}
		stopPreviousVoice?.();
		const stop = () => finish("idle");
		let timer: number | undefined;
		function finish(next?: PlaybackState) {
			if (playback.current?.context !== context) return;
			window.clearInterval(timer);
			playback.current = null;
			if (stopPreviousVoice === stop) stopPreviousVoice = undefined;
			context.onstatechange = null;
			void context.close().catch(() => {});
			if (next) {
				setElapsed(0);
				setState(next);
			}
		}
		playback.current = { context, finish };
		stopPreviousVoice = stop;
		setState("loading");
		const count = localParts?.length ?? additional.length + 1;
		async function loadAudio(index: number) {
			if (localParts) return localParts[index];
			if (!index) return load();
			const next = additional[index - 1];
			return next && loadPart(next);
		}
		async function playPart(index: number) {
			const blob = await loadAudio(index);
			if (playback.current?.context !== context) return;
			if (!blob) throw new Error("voice_part_missing");
			const decoder = count > 1 ? new OfflineAudioContext(1, 1, 16_000) : context;
			const buffer = await decoder.decodeAudioData(await blob.arrayBuffer());
			if (playback.current?.context !== context) return;
			const source = context.createBufferSource();
			source.buffer = buffer;
			source.connect(context.destination);
			source.onended =
				index + 1 < count
					? () => {
							if (playback.current?.context === context) void playPart(index + 1).catch(() => finish("error"));
						}
					: stop;
			const update = () => setState(context.state === "running" ? "playing" : "paused");
			context.onstatechange = update;
			source.start();
			if (showProgress && count === 1 && buffer.length) {
				const data = buffer.getChannelData(0);
				const width = data.length / bars.length;
				const peaks = bars.map((i) => {
					let peak = 0;
					for (let j = Math.floor(width * i); j < width * (i + 1); j += Math.max(1, Math.floor(width / 256)))
						peak = Math.max(peak, Math.abs(data[j] ?? 0));
					return Math.sqrt(peak);
				});
				setLevels(peaks);
				const start = context.currentTime;
				timer = window.setInterval(() => {
					if (context.state === "running") setElapsed(Math.min(durationMs, (context.currentTime - start) * 1000));
				}, 150);
			}
			update();
		}
		try {
			// Unlock audio in this click. The private file may take longer than the activation lasts.
			await Promise.all([context.resume(), playPart(0)]);
		} catch {
			finish("error");
		}
	}

	const seconds = Math.max(1, Math.floor(durationMs / 1000));
	const duration =
		seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : `${seconds}″`;
	const clock = (ms: number) => {
		const total = Math.floor(ms / 1000);
		return [...(total >= 3600 ? [Math.floor(total / 3600)] : []), Math.floor(total / 60) % 60, total % 60]
			.map((n) => String(n).padStart(2, "0"))
			.join(":");
	};
	const playing = state === "playing";
	const loading = state === "loading";
	const failed = state === "error";
	const Icon = loading ? LoaderCircle : failed ? RotateCcw : playing ? Pause : showProgress ? Play : Wifi;
	const label = loading
		? t("app.loading")
		: failed
			? t("chat.voicePlaybackFailed")
			: t(playing ? "chat.pauseVoice" : "chat.playVoice");
	return (
		<button
			type="button"
			style={showProgress ? undefined : { width: voiceBubbleWidth(durationMs) }}
			className={`message-bubble message-voice-button ${showProgress ? "" : "message-voice-clip"} ${self ? "message-bubble-outgoing" : "message-bubble-incoming"}`}
			aria-label={`${label} · ${duration}`}
			aria-busy={loading || undefined}
			data-voice-state={state}
			disabled={loading}
			onClick={() => void togglePlayback()}
		>
			<Icon
				aria-hidden="true"
				size={showProgress ? 17 : 20}
				className={
					loading ? "motion-safe:animate-spin" : Icon === Wifi ? (self ? "-rotate-90" : "rotate-90") : undefined
				}
			/>
			{showProgress ? (
				<span className="record-wave" aria-hidden>
					{bars.map((j) => (
						<span
							key={j}
							data-played={j * durationMs < elapsed * bars.length || undefined}
							style={{ height: 4 + 18 * (levels[j] ?? 0.35) }}
						/>
					))}
				</span>
			) : null}
			<span className="message-voice-duration">
				{showProgress
					? (playing || state === "paused" ? `${clock(elapsed)} / ` : "") + clock(seconds * 1000)
					: duration}
			</span>
			{failed ? (
				<span className="sr-only" role="status">
					{label}
				</span>
			) : null}
		</button>
	);
}
