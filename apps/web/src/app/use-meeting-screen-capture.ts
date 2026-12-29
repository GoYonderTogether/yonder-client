import { useEffect, useEffectEvent, useRef, useState } from "react";
import { macMeetingScreen, macScreenToken } from "../lib/mac-meeting-screen.ts";
import { invokeMeetingRecorder } from "../lib/meeting-recorder.ts";
import { isDesktopExperience, isMacDesktopShell } from "../lib/platform.ts";

export type ClipReceipt = { clipId: string; serverAtMs: number };
export type ClipInfo = {
	startedAtMs: number;
	durationMs: number;
	contentType: string;
	receipt?: ClipReceipt;
	onUploaded?: (receipt: ClipReceipt) => Promise<void>;
};
export type SaveMeetingClip = (blob: Blob, info: ClipInfo) => Promise<void>;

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
	nativeToken?: string;
	autoCapture?: boolean;
	pending?: Promise<void>;
	photo?: Promise<void>;
	clip?: Clip;
	stop?: Promise<void>;
}

export function recordMeetingClip(stream: MediaStream): Recording {
	// WebKit can advertise a format but reject the particular capture stream on start.
	const formats = isDesktopExperience()
		? ["video/webm;codecs=vp8", "video/webm", "video/mp4"]
		: ["video/mp4", "video/webm", "video/webm;codecs=vp8"];
	for (const mimeType of formats) {
		if (!MediaRecorder.isTypeSupported?.(mimeType)) continue;
		try {
			return startRecorder(new MediaRecorder(stream, { mimeType }));
		} catch (error) {
			if (!(error instanceof DOMException) || error.name !== "NotSupportedError") throw error;
		}
	}
	return startRecorder(new MediaRecorder(stream));
}

function startRecorder(recorder: MediaRecorder): Recording {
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
	recorder.start(1000);
	return { recorder, clip };
}

export function useMeetingScreenCapture(
	onClip?: SaveMeetingClip | undefined,
	onAutoPhoto?: ((blob: Blob) => Promise<void>) | undefined,
	photoLimitReached = false,
) {
	const entries = useRef(new Map<string, ScreenSource>());
	const nextId = useRef(0);
	const mounted = useRef(true);
	const selection = useRef<AbortController | null>(null);
	const generation = useRef(0);
	const [sources, setSources] = useState<ScreenSource[]>([]);
	const [selecting, setSelecting] = useState(false);
	const [error, setError] = useState<
		| "screenUnavailable"
		| "autoCaptureFailed"
		| "screenStartFailed"
		| "snapshotFailed"
		| "screenSaveFailed"
		| "screenDenied"
		| "screenUnsupported"
		| "screenInterrupted"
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
		if (source.pending) return source.pending.then(() => stop(id));
		if (source.photo) return source.photo.then(() => stop(id));
		if (source.phase === "preview") {
			remove(source);
			return Promise.resolve();
		}
		const recording = source.recording;
		const nativeToken = source.nativeToken;
		const startedAtMs = Date.now();
		const upload = async () => {
			try {
				if (!source.clip && nativeToken) {
					const stopped = await invokeMeetingRecorder<{
						clipToken: string;
						durationMs: number;
						byteLength: number;
						contentType: string;
					}>("screen_record_stop", { token: nativeToken });
					const raw = await invokeMeetingRecorder<ArrayBuffer | number[] | Uint8Array>("screen_record_read", {
						clipToken: stopped.clipToken,
					});
					const bytes =
						raw instanceof Uint8Array
							? new Uint8Array(raw)
							: raw instanceof ArrayBuffer
								? new Uint8Array(raw)
								: Uint8Array.from(raw);
					source.clip = {
						blob: new Blob([bytes], { type: stopped.contentType || "video/mp4" }),
						startedAtMs: Math.max(0, startedAtMs - stopped.durationMs),
						durationMs: stopped.durationMs,
						contentType: stopped.contentType || "video/mp4",
					};
					void invokeMeetingRecorder("screen_record_discard", { clipToken: stopped.clipToken }).catch(() => {});
					source.release();
				} else if (!source.clip && recording) {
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
			const nativeToken = native ? macScreenToken(picked) : undefined;
			entries.current.set(id, {
				id,
				label: native || track.label.includes("://") ? "" : track.label,
				stream: picked,
				track,
				phase: "preview",
				release,
				...(nativeToken ? { nativeToken, autoCapture: false } : {}),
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

	function sendCommand(source: ScreenSource, command: "screen_record_start" | "screen_set_auto_capture") {
		const startRecording = command === "screen_record_start";
		const enabled = !source.autoCapture;
		const args = startRecording ? { token: source.nativeToken } : { token: source.nativeToken, enabled };
		source.pending = invokeMeetingRecorder<boolean>(command, args)
			.then((ok) => {
				if (!ok) throw new Error(command);
				if (startRecording) source.phase = "recording";
				else source.autoCapture = enabled;
			})
			.catch(() => {
				if (mounted.current) setError(startRecording ? "screenStartFailed" : "autoCaptureFailed");
			})
			.finally(() => {
				delete source.pending;
				publish();
			});
		publish();
	}

	function start(id: string) {
		const source = entries.current.get(id);
		if (source?.phase !== "preview" || source.pending) return;
		setError(undefined);
		if (source.nativeToken) return sendCommand(source, "screen_record_start");
		try {
			source.recording = recordMeetingClip(source.stream);
			source.phase = "recording";
			publish();
		} catch {
			setError("screenStartFailed");
		}
	}

	function toggleAutoCapture(id: string) {
		const source = entries.current.get(id);
		if (
			!source?.nativeToken ||
			!onAutoPhoto ||
			(photoLimitReached && !source.autoCapture) ||
			source.pending ||
			source.stop ||
			source.phase === "failed"
		)
			return;
		setError(undefined);
		sendCommand(source, "screen_set_auto_capture");
	}

	const stopAutoAtLimit = useEffectEvent(() => {
		for (const source of entries.current.values()) {
			if (source.autoCapture) toggleAutoCapture(source.id);
		}
	});
	useEffect(() => {
		if (photoLimitReached) stopAutoAtLimit();
	}, [photoLimitReached]);

	const pollAutoPhoto = useEffectEvent(async () => {
		if (!onAutoPhoto || photoLimitReached) return;
		for (const source of entries.current.values()) {
			if (!source.nativeToken || !source.autoCapture || source.photo || source.pending) continue;
			if (source.phase !== "preview" && source.phase !== "recording") continue;
			source.photo = invokeMeetingRecorder<ArrayBuffer | number[] | Uint8Array>("screen_auto_frame", {
				token: source.nativeToken,
			})
				.then(async (raw) => {
					if (!source.autoCapture) return;
					const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw);
					if (bytes.byteLength) await onAutoPhoto(new Blob([bytes], { type: "image/jpeg" }));
				})
				.catch(() => {
					if (mounted.current) setError("snapshotFailed");
				})
				.finally(() => {
					delete source.photo;
				});
			await source.photo;
		}
	});
	const autoCapturing = sources.some(
		(source) => source.autoCapture && (source.phase === "preview" || source.phase === "recording"),
	);
	useEffect(() => {
		if (!autoCapturing) return;
		const timer = setInterval(() => {
			void pollAutoPhoto();
		}, 2000);
		return () => clearInterval(timer);
	}, [autoCapturing]);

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
		toggleAutoCapture,
		dismissFailed,
		dismissError: () => setError(undefined),
		finish,
	};
}
