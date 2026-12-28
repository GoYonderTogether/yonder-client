import type { MeetingRecord } from "@yonder/protocol";
import { IconButton } from "@yonder/ui-components";
import { ApiError, chatCacheGeneration, loadMedia, useApi } from "@yonder/ui-data";
import { LoaderCircle, Pause, Play } from "lucide-react";
import { type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { recordingDuration } from "../features/meetings/index.ts";
import { audioPeaks, timelinePeaks } from "../lib/meeting-audio-peaks.ts";
import { meetingAudioTimeline, playMeetingAudio } from "../lib/meeting-audio-playback.ts";
import { readMeetingAudio } from "../lib/meeting-recorder.ts";

type AudioState = "idle" | "loading" | "playing" | "unavailable" | "error";
class RecordingAudioUnavailable extends Error {}

function time(ms: number) {
	return recordingDuration(ms).replace(/^00:/, "");
}

export interface MeetingAudioControls {
	seekTo: (ms: number) => void;
	position: () => number;
}

export function MeetingAudio({
	meeting,
	ownerId,
	ref,
	onPosition,
	onScrub,
	onOpenTranscript,
}: {
	meeting: MeetingRecord;
	ownerId: string;
	ref: Ref<MeetingAudioControls>;
	onPosition?: ((position: number | null) => void) | undefined;
	onScrub?: ((ms: number) => void) | undefined;
	onOpenTranscript?: ((ms: number) => void) | undefined;
}) {
	const { t } = useTranslation();
	const api = useApi();
	const player = useRef<HTMLElement>(null);
	const context = useRef<AudioContext | null>(null);
	const playback = useRef<ReturnType<typeof playMeetingAudio> | null>(null);
	const scrub = useRef<boolean | null>(null);
	const [state, setState] = useState<AudioState>("idle");
	const [position, setPosition] = useState(0);
	const [decoded, setDecoded] = useState<ReadonlyMap<number, number[]>>(new Map());
	const timeline = useMemo(() => meetingAudioTimeline(meeting.segments), [meeting.segments]);
	const duration = timeline.at(-1)?.end ?? 0;
	const active = state === "playing" || state === "loading";
	const peaks = useMemo(
		() => timelinePeaks(timeline, decoded, duration).map((peak, x) => ({ peak, x })),
		[timeline, decoded, duration],
	);

	useEffect(() => {
		onPosition?.(state === "playing" ? position : null);
	}, [onPosition, position, state]);

	const pause = useCallback(() => {
		const session = playback.current;
		if (!session) return;
		playback.current = null;
		setPosition(session.position());
		session.stop();
		setState("idle");
	}, []);

	useEffect(() => {
		const element = player.current;
		if (!element || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(([entry]) => {
			if (entry && !entry.isIntersecting) pause();
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [pause]);

	useEffect(
		() => () => {
			playback.current?.stop();
			playback.current = null;
			void context.current?.close().catch(() => {});
			context.current = null;
		},
		[],
	);

	useEffect(() => {
		if (meeting.audioRetained === false) pause();
	}, [meeting.audioRetained, pause]);

	useEffect(() => {
		if (state !== "playing") return;
		const timer = window.setInterval(() => {
			const session = playback.current;
			if (session) setPosition(session.position());
		}, 100);
		return () => window.clearInterval(timer);
	}, [state]);

	function play(from: number) {
		playback.current?.stop();
		const start = from < duration ? from : 0;
		setPosition(start);
		setState("loading");
		try {
			context.current ??= new AudioContext();
			const generation = chatCacheGeneration();
			const session = playMeetingAudio(
				context.current,
				timeline,
				start,
				async (part, signal) => {
					const valid = () => {
						signal.throwIfAborted();
						if (generation !== chatCacheGeneration()) throw new RecordingAudioUnavailable();
					};
					let local: Awaited<ReturnType<typeof readMeetingAudio>> | undefined;
					try {
						local = await readMeetingAudio(ownerId, meeting.clientRecordingId, part.index);
					} catch {
						signal.throwIfAborted();
					}
					valid();
					if (local) return new Uint8Array(local).buffer;
					if (!part.uploaded || meeting.audioRetained === false) throw new RecordingAudioUnavailable();
					try {
						const media = await loadMedia(ownerId, { meetingId: meeting.id, segmentIndex: part.index }, "original", {
							sign: () => api.meetingAudioDownload(meeting.id, part.index, signal),
							local: () => api.meetingAudio(meeting.id, part.index, signal),
							kind: "audio",
							byteLength: part.byteLength,
							signal,
						});
						valid();
						if (!media) throw new RecordingAudioUnavailable();
						return await media.blob.arrayBuffer();
					} catch (error) {
						if (error instanceof ApiError && error.status === 404) throw new RecordingAudioUnavailable();
						throw error;
					}
				},
				() => setState("playing"),
				(part, buffer) => {
					if (decoded.has(part.index)) return;
					const values = audioPeaks(buffer);
					setDecoded((old) => (old.has(part.index) ? old : new Map(old).set(part.index, values)));
				},
			);
			playback.current = session;
			void session.done.then(
				() => {
					if (playback.current !== session) return;
					playback.current = null;
					setPosition(duration);
					setState("idle");
				},
				(error: unknown) => {
					if (playback.current !== session) return;
					pause();
					setState(error instanceof RecordingAudioUnavailable ? "unavailable" : "error");
				},
			);
		} catch {
			setState("error");
		}
	}

	function seek(to: number, resume = Boolean(playback.current)) {
		if (resume && to < duration) play(to);
		else {
			pause();
			setPosition(to);
		}
	}
	useImperativeHandle(ref, () => ({
		seekTo: (ms) => seek(Math.min(ms, duration)),
		position: () => playback.current?.position() ?? position,
	}));

	function finishScrub(to: number) {
		const resume = scrub.current;
		if (resume === null) return;
		scrub.current = null;
		seek(to, resume);
		onScrub?.(to);
	}

	const audioTitle = t(
		meeting.offlineMerge?.mergedId === meeting.id ? "meetingRecorder.mergeTitle" : "meetingRecorder.archiveAudio",
	);
	const label = t(active ? "meetingRecorder.pausePlayback" : "meetingRecorder.play");
	const Icon = state === "loading" ? LoaderCircle : active ? Pause : Play;
	const failure =
		state === "unavailable"
			? t("meetingRecorder.archiveAudioUnavailable")
			: state === "error"
				? t("meetingRecorder.playFailed")
				: null;

	return (
		<section className="recording-audio col-span-full" aria-label={audioTitle} ref={player}>
			<p className="recording-audio-title text-caption font-medium">{audioTitle}</p>
			<div className="flex items-center gap-[var(--spacing-3)]">
				<IconButton
					aria-label={label}
					aria-busy={state === "loading" || undefined}
					title={label}
					variant="primary"
					className="recording-audio-play shrink-0 rounded-[var(--radius-full)]"
					onClick={() => (active ? pause() : play(position))}
				>
					<Icon
						aria-hidden="true"
						className={state === "loading" ? "motion-safe:animate-spin" : undefined}
						fill={state === "loading" ? "none" : "currentColor"}
					/>
				</IconButton>
				<div className="min-w-0 flex-1">
					<div data-focus-frame className="recording-audio-scrubber" data-wave={peaks.length > 0 || undefined}>
						{peaks.length ? (
							<svg viewBox="0 0 144 24" preserveAspectRatio="none" aria-hidden="true" className="recording-audio-wave">
								{peaks.map(({ peak, x }) =>
									peak === null ? null : (
										<rect
											key={`wave-${x}`}
											x={x}
											width=".7"
											y={12 - Math.max(0.35, peak * 11)}
											height={Math.max(0.7, peak * 22)}
											fill="currentColor"
											data-played={(x / peaks.length) * duration <= position || undefined}
										/>
									),
								)}
							</svg>
						) : null}
						<input
							data-focus-proxy
							className="recording-audio-seek"
							type="range"
							min={0}
							max={duration}
							step="any"
							value={Math.min(position, duration)}
							style={
								{
									"--audio-progress": `${duration > 0 ? Math.min(100, (position / duration) * 100) : 0}%`,
								} as React.CSSProperties
							}
							aria-label={t("meetingRecorder.playbackPosition")}
							aria-valuetext={time(position)}
							onPointerDown={(event) => {
								if (!event.isPrimary || event.button !== 0) return;
								scrub.current = Boolean(playback.current);
								pause();
							}}
							onPointerUp={(event) => finishScrub(event.currentTarget.valueAsNumber)}
							onPointerCancel={(event) => finishScrub(event.currentTarget.valueAsNumber)}
							onKeyDown={
								onOpenTranscript
									? (event) => {
											const direction =
												event.key === "ArrowRight" || event.key === "ArrowUp"
													? 1
													: event.key === "ArrowLeft" || event.key === "ArrowDown"
														? -1
														: 0;
											if (!direction) return;
											event.preventDefault();
											const to = Math.min(duration, Math.max(0, event.currentTarget.valueAsNumber + direction * 5000));
											seek(to);
											onScrub?.(to);
										}
									: undefined
							}
							onChange={(event) => {
								const to = event.currentTarget.valueAsNumber;
								if (scrub.current !== null) setPosition(to);
								else {
									seek(to);
									onScrub?.(to);
								}
							}}
						/>
					</div>
					<div className="recording-audio-times flex justify-between text-micro tabular-nums text-[var(--color-text-secondary)]">
						{onOpenTranscript ? (
							<button type="button" onClick={() => onOpenTranscript(position)}>
								{time(position)} · {t("meetingRecorder.archiveOriginal")}
							</button>
						) : (
							<span>{time(position)}</span>
						)}
						<span>{time(duration)}</span>
					</div>
				</div>
			</div>
			{failure ? (
				<p className="text-caption text-[var(--color-text-secondary)]" role="status">
					{failure}
				</p>
			) : null}
		</section>
	);
}
