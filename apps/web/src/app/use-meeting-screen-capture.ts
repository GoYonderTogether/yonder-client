import { useEffect, useEffectEvent, useRef, useState } from "react";
import { macMeetingScreen } from "../lib/mac-meeting-screen.ts";
import { isDesktopExperience, isMacDesktopShell } from "../lib/platform.ts";

export type SaveMeetingClip = (
	blob: Blob,
	info: { startedAtMs: number; durationMs: number; contentType: string },
) => Promise<void>;

type Clip = { blob: Blob; startedAtMs: number; durationMs: number; contentType: string };
type Recording = { recorder: MediaRecorder; clip: Promise<Clip> };
type Phase = "preview" | "recording" | "saving" | "failed";

interface ScreenSource {
	id: string;
	label: string;
	stream: MediaStream;
	track: MediaStreamTrack;
	phase: Phase;
	release: () => void;
	recording?: Recording;
	clip?: Clip;
	stop?: Promise<void>;
}

export function recordMeetingClip(stream: MediaStream): Recording {
	const mimeType = ["video/webm;codecs=vp8", "video/webm", "video/mp4"].find((type) =>
		MediaRecorder.isTypeSupported(type),
	);
	const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
	const startedAtMs = Date.now();
	const chunks: Blob[] = [];
	const clip = new Promise<Clip>((resolve, reject) => {
		recorder.addEventListener("dataavailable", ({ data }) => {
			if (data.size) chunks.push(data);
		});
		recorder.addEventListener("error", reject, { once: true });
		recorder.addEventListener(
			"stop",
			() => {
				// The upload-signature route accepts a base MIME type. The recorder keeps its codec in the file.
				const contentType = (recorder.mimeType || chunks[0]?.type || "video/webm").split(";")[0] ?? "video/webm";
				resolve({
					blob: new Blob(chunks, { type: contentType }),
					startedAtMs,
					durationMs: Math.max(1, Date.now() - startedAtMs),
					contentType,
				});
			},
			{ once: true },
		);
	});
	// An OS-ended stream can settle before the UI asks to save it. Save observes the original promise.
	void clip.catch(() => {});
	recorder.start();
	return { recorder, clip };
}

export function useMeetingScreenCapture(onClip?: SaveMeetingClip | undefined) {
	const entries = useRef(new Map<string, ScreenSource>());
	const nextId = useRef(0);
	const mounted = useRef(true);
	const selection = useRef<AbortController | null>(null);
	const generation = useRef(0);
	const [sources, setSources] = useState<ScreenSource[]>([]);
	const [selecting, setSelecting] = useState(false);
	const [error, setError] = useState<
		"screenUnavailable" | "screenSaveFailed" | "screenDenied" | "screenUnsupported" | "screenInterrupted"
	>();
	const native = isMacDesktopShell();
	const supported =
		Boolean(onClip) &&
		isDesktopExperience() &&
		(native || typeof navigator.mediaDevices?.getDisplayMedia === "function") &&
		typeof MediaRecorder !== "undefined";

	function publish() {
		if (mounted.current) setSources([...entries.current.values()].map((source) => ({ ...source })));
	}

	function remove(source: ScreenSource) {
		source.release();
		entries.current.delete(source.id);
		publish();
	}

	function stop(id: string): Promise<void> {
		const source = entries.current.get(id);
		if (!source) return Promise.resolve();
		if (source.stop) return source.stop;
		if (source.phase === "preview") {
			remove(source);
			return Promise.resolve();
		}
		const recording = source.recording;
		const upload = async () => {
			try {
				if (!source.clip && recording) {
					if (recording.recorder.state !== "inactive") recording.recorder.stop();
					source.release();
					source.clip = await recording.clip;
				}
				const clip = source.clip;
				if (!clip?.blob.size || !onClip) throw new Error("screen_clip_unavailable");
				await onClip(clip.blob, {
					startedAtMs: clip.startedAtMs,
					durationMs: clip.durationMs,
					contentType: clip.contentType,
				});
				remove(source);
				if (mounted.current && ![...entries.current.values()].some((entry) => entry.phase === "failed"))
					setError((previous) => (previous === "screenSaveFailed" ? undefined : previous));
			} catch (error) {
				source.release();
				source.phase = "failed";
				if (mounted.current) setError("screenSaveFailed");
				throw error;
			} finally {
				delete source.stop;
				publish();
			}
		};
		source.phase = "saving";
		source.stop = Promise.resolve().then(upload);
		publish();
		return source.stop;
	}

	async function add() {
		if (!supported || selection.current) return;
		const controller = new AbortController();
		selection.current = controller;
		const request = generation.current;
		setSelecting(true);
		setError(undefined);
		let stream: MediaStream | undefined;
		try {
			// Called directly from the user's button. Each display gets its own system picker.
			stream = native
				? await macMeetingScreen(controller.signal)
				: await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
			if (!mounted.current || request !== generation.current) return;
			const track = stream.getVideoTracks()[0];
			if (!track || track.readyState === "ended") throw new Error("screen_track_unavailable");
			const id = String(++nextId.current);
			const picked = stream;
			const ended = () => void stop(id).catch(() => {});
			let released = false;
			const release = () => {
				if (released) return;
				released = true;
				track.removeEventListener("ended", ended);
				controller.abort();
				if (!native) for (const part of picked.getTracks()) part.stop();
			};
			track.addEventListener("ended", ended);
			entries.current.set(id, {
				id,
				label: native ? "" : track.label,
				stream: picked,
				track,
				phase: "preview",
				release,
			});
			stream = undefined;
			publish();
			return id;
		} catch (cause) {
			if (!mounted.current || request !== generation.current) return;
			const code = cause instanceof DOMException ? cause.name : cause instanceof Error ? cause.message : cause;
			if (code === "AbortError" || code === "screen_cancelled") return;
			if (code === "NotAllowedError" || code === "screen_denied") setError("screenDenied");
			else if (code === "NotSupportedError" || code === "screen_unsupported") setError("screenUnsupported");
			else if (code === "NotReadableError") setError("screenInterrupted");
			else setError("screenUnavailable");
		} finally {
			if (!native) for (const part of stream?.getTracks() ?? []) part.stop();
			if (stream) controller.abort();
			selection.current = null;
			if (mounted.current) setSelecting(false);
		}
	}

	function start(id: string) {
		setError(undefined);
		for (const source of entries.current.values()) {
			if (source.id !== id || source.phase !== "preview") continue;
			try {
				source.recording = recordMeetingClip(source.stream);
				source.phase = "recording";
			} catch {
				setError("screenUnavailable");
			}
		}
		publish();
	}

	function dismissFailed(id: string) {
		const source = entries.current.get(id);
		if (source?.phase === "failed" && !source.clip?.blob.size) remove(source);
	}

	async function finish() {
		generation.current++;
		selection.current?.abort();
		const result = await Promise.allSettled([...entries.current.keys()].map(stop));
		const failure = result.find(({ status }) => status === "rejected");
		if (failure?.status === "rejected") throw failure.reason;
	}

	const finishOnUnmount = useEffectEvent(finish);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			void finishOnUnmount().catch(() => {});
		};
	}, []);

	return {
		supported,
		sources,
		selecting,
		error,
		add,
		start,
		stop,
		dismissFailed,
		dismissError: () => setError(undefined),
		finish,
	};
}
