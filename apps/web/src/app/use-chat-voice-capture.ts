import { chatCacheGeneration } from "@yonder/ui-data";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MEETING_RATE } from "../lib/browser-meeting-wav.ts";
import { type ChatVoice, VOICE_CHECKPOINT_BYTES, VOICE_MAX_BYTES, VOICE_MIN_BYTES } from "../lib/chat-voice.ts";
import { isIosChatCaptureSupported, startIosChatCapture } from "../lib/ios-chat-capture.ts";
import { voiceMicrophone, voiceWorklet } from "../lib/voice-input.ts";
import { startVoiceTranscript } from "../lib/voice-transcript.ts";
import type { ComposerProps } from "./composer-props.ts";

const bytesPerSecond = MEETING_RATE * 2;
type Phase = "idle" | "starting" | "held" | "transcribing";
type Capture = {
	recording: ChatVoice;
	saveDraft: ComposerProps["onSendVoice"];
	stopped?: boolean;
	generation: number;
	bytes: number;
	pending: ArrayBuffer[];
	pendingBytes: number;
	path: string;
	native?: Awaited<ReturnType<typeof startIosChatCapture>>;
	nativeRequest?: AbortController;
	firstFrameTimer?: ReturnType<typeof setTimeout>;
	context?: AudioContext;
	stream?: MediaStream;
	node?: AudioWorkletNode;
	recognition?: ReturnType<typeof startVoiceTranscript>;
	flush?: () => void;
};

function release(capture: Capture) {
	if (capture.stopped) return;
	capture.stopped = true;
	clearTimeout(capture.firstFrameTimer);
	capture.nativeRequest?.abort();
	if (capture.context) capture.context.onstatechange = null;
	capture.stream?.getTracks().forEach((track) => {
		track.onended = null;
		track.stop();
	});
	capture.node?.disconnect();
	void capture.context?.close().catch(() => {});
}

function checkpoint(capture: Capture) {
	if (!capture.pendingBytes) return;
	capture.recording.parts.push(new Blob(capture.pending));
	capture.pending = [];
	capture.pendingBytes = 0;
}

// Only prepare the processor. No microphone stream or WebSocket until a deliberate hold.
function prepareAudio(context = new AudioContext()) {
	const script = URL.createObjectURL(new Blob([voiceWorklet], { type: "text/javascript" }));
	const ready = Promise.resolve()
		.then(() => context.audioWorklet.addModule(script))
		.finally(() => URL.revokeObjectURL(script));
	return { context, ready };
}

export function useChatVoiceCapture({
	visible,
	pendingPermission,
	conversationId,
	onError,
	saveDraft,
	onActivityChange,
	openVoiceSocket,
}: {
	visible: boolean;
	conversationId?: string | undefined;
	pendingPermission: () => Promise<void> | undefined;
	onError: (key: string) => void;
	saveDraft?: ComposerProps["onSendVoice"];
	onActivityChange?: ((active: boolean) => void) | undefined;
	openVoiceSocket?: (() => WebSocket) | undefined;
}) {
	const [phase, setPhase] = useState<Phase>("idle");
	const [seconds, setSeconds] = useState(0);
	const [fallback, setFallback] = useState(false);
	const current = useRef<Capture | null>(null);
	const prepared = useRef<ReturnType<typeof prepareAudio> | null>(null);
	const wave = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!visible || isIosChatCaptureSupported() || !globalThis.AudioWorkletNode || !globalThis.AudioContext) return;
		let audio: ReturnType<typeof prepareAudio>;
		try {
			audio = prepareAudio();
		} catch {
			return; // Restricted WebViews may only allow creating a context on press.
		}
		prepared.current = audio;
		const dispose = () => {
			if (prepared.current !== audio) return;
			prepared.current = null;
			void audio.context.close().catch(() => {});
		};
		void audio.ready.catch(dispose);
		void audio.context.suspend?.().catch(dispose);
		const timer = setTimeout(dispose, 8000);
		document.addEventListener("visibilitychange", dispose);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", dispose);
			dispose();
		};
	}, [visible]);
	const mounted = useRef(false);
	const operation = useRef<AbortController | undefined>(undefined);
	const reportError = useRef(onError);
	reportError.current = onError;
	const activity = useRef(onActivityChange);
	activity.current = onActivityChange;

	// Only an explicit discard may throw away a usable recording. Never send on interruption.
	const stop = useCallback((preserve: boolean) => {
		operation.current?.abort();
		const capture = current.current;
		if (capture) {
			current.current = null;
			capture.flush?.();
			capture.recognition?.stop();
			release(capture);
			activity.current?.(false);
			if (
				preserve &&
				capture.saveDraft &&
				capture.bytes >= VOICE_MIN_BYTES &&
				capture.generation === chatCacheGeneration()
			) {
				checkpoint(capture);
				void capture.saveDraft({ ...capture.recording, audioOnly: true }, new AbortController().signal).catch(() => {
					if (mounted.current) reportError.current("chat.recordingFailed");
				});
			}
		}
		if (mounted.current) setPhase("idle");
	}, []);

	useLayoutEffect(() => {
		mounted.current = true;
		const interrupt = () => stop(true);
		const hidden = () => {
			if (document.hidden) interrupt();
		};
		document.addEventListener("visibilitychange", hidden);
		window.addEventListener("pagehide", interrupt);
		return () => {
			mounted.current = false;
			interrupt();
			document.removeEventListener("visibilitychange", hidden);
			window.removeEventListener("pagehide", interrupt);
		};
	}, [stop]);

	async function start(preparedContext?: AudioContext) {
		if (current.current || operation.current || !mounted.current) {
			void preparedContext?.close().catch(() => {});
			return false;
		}
		const useNative = isIosChatCaptureSupported();
		const webAvailable =
			typeof navigator.mediaDevices?.getUserMedia === "function" &&
			typeof globalThis.AudioContext === "function" &&
			typeof globalThis.AudioWorkletNode === "function";
		if (!useNative && !webAvailable) {
			void preparedContext?.close().catch(() => {});
			onError("chat.voiceUnsupported");
			return false;
		}
		const recording = { nonce: `hold:${crypto.randomUUID()}`, parts: [] };
		const capture: Capture = {
			recording,
			saveDraft,
			generation: chatCacheGeneration(),
			bytes: 0,
			pending: [],
			pendingBytes: 0,
			path: window.location.pathname,
		};
		current.current = capture;
		setSeconds(0);
		setFallback(false);
		setPhase("starting");
		onError("");
		onActivityChange?.(true);
		try {
			const interrupted = () => {
				if (current.current !== capture) return;
				if (!capture.saveDraft || capture.bytes < VOICE_MIN_BYTES) onError("chat.voiceInterrupted");
				stop(true);
			};
			const onFrame = (data: ArrayBuffer) => {
				if (current.current !== capture || capture.stopped) return;
				const capacity = VOICE_MAX_BYTES - capture.bytes;
				const frame = data.byteLength > capacity ? data.slice(0, capacity) : data;
				if (!frame.byteLength) return;
				if (!capture.bytes) {
					clearTimeout(capture.firstFrameTimer);
					if (openVoiceSocket) {
						capture.recognition = startVoiceTranscript(openVoiceSocket, () => {}, undefined, conversationId, "hold");
						void capture.recognition.result.then((text) => {
							if (!text && current.current === capture && !capture.stopped) setFallback(true);
						});
					}
					setPhase("held");
				}
				if (wave.current) {
					const samples = new Int16Array(frame);
					const bars = wave.current.children;
					for (let i = 0; i < bars.length; i++) {
						const start = Math.floor((i * samples.length) / bars.length);
						const end = Math.floor(((i + 1) * samples.length) / bars.length);
						let peak = 0;
						for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(samples[j] ?? 0));
						(bars[i] as HTMLElement).style.setProperty("--level", String(Math.min(1, peak / 7000)));
					}
				}
				capture.recognition?.frame(frame);
				const previous = Math.floor(capture.bytes / bytesPerSecond);
				capture.bytes += frame.byteLength;
				const elapsed = Math.floor(capture.bytes / bytesPerSecond);
				if (elapsed !== previous) setSeconds(elapsed);
				capture.pending.push(frame);
				capture.pendingBytes += frame.byteLength;
				if (capture.pendingBytes >= VOICE_CHECKPOINT_BYTES) checkpoint(capture);
				// Stop the hardware at the limit. The finger still decides send or cancel.
				if (capture.bytes >= VOICE_MAX_BYTES && !operation.current) release(capture);
			};
			const permission = pendingPermission();
			if (useNative) {
				void preparedContext?.close().catch(() => {});
				preparedContext = undefined;
				if (permission) await permission;
				if (current.current !== capture) return false;
				capture.nativeRequest = new AbortController();
				const native = await startIosChatCapture({
					onFrame,
					onInterrupted: interrupted,
					signal: capture.nativeRequest.signal,
				});
				if (current.current !== capture) {
					native?.cancel();
					return false;
				}
				if (native) {
					capture.native = native;
					return true;
				}
				// Older iOS shells have no native input bridge. Never switch sources mid-utterance.
				if (!webAvailable) {
					onError("chat.voiceUnsupported");
					stop(true);
					return false;
				}
			}
			const microphone = (async () => {
				if (!useNative && permission) await permission;
				if (current.current !== capture) return;
				const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...voiceMicrophone, channelCount: 1 } });
				if (current.current !== capture) {
					for (const track of stream.getTracks()) track.stop();
					return;
				}
				capture.stream = stream;
				return stream;
			})();
			const graph = (async () => {
				const { context, ready } = prepared.current ?? prepareAudio(preparedContext);
				prepared.current = null;
				capture.context = context;
				await Promise.all([context.resume(), ready]);
				return context;
			})();
			const [stream, context] = await Promise.all([microphone, graph]);
			if (!stream || current.current !== capture) return false;
			const node = new AudioWorkletNode(context, "voice-input", { processorOptions: { firstFrameSamples: 320 } });
			capture.node = node;
			stream.getAudioTracks().forEach((track) => {
				track.onended = interrupted;
			});
			context.onstatechange = () => {
				if (context.state !== "running") interrupted();
			};
			capture.firstFrameTimer = setTimeout(interrupted, 2500);
			node.onprocessorerror = interrupted;
			node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer | "flushed">) => {
				if (data === "flushed") capture.flush?.();
				else onFrame(data);
			};
			context.createMediaStreamSource(stream).connect(node).connect(context.destination);
			return true;
		} catch (error) {
			if (current.current !== capture) return false;
			onError(
				error instanceof DOMException && error.name === "NotAllowedError"
					? "chat.microphoneDenied"
					: "chat.recordingFailed",
			);
			stop(true);
			return false;
		}
	}

	async function finish(send: NonNullable<ComposerProps["onSendVoice"]>) {
		const capture = current.current;
		if (!capture || operation.current) return;
		const { recording, recognition, path, generation } = capture;
		if (path !== window.location.pathname || !capture.bytes) {
			stop(true);
			return;
		}
		const controller = new AbortController();
		const { signal } = controller;
		operation.current = controller;
		setPhase("transcribing");
		if (recognition) signal.addEventListener("abort", recognition.stop, { once: true });
		try {
			const flushed =
				capture.bytes >= VOICE_MAX_BYTES ||
				(capture.native
					? await capture.native.finish().catch(() => false)
					: await new Promise<boolean>((resolve) => {
							const fallback = setTimeout(() => resolve(false), 1000);
							capture.flush = () => {
								clearTimeout(fallback);
								resolve(true);
							};
							capture.node?.port.postMessage("flush");
						}));
			if (current.current !== capture) return;
			release(capture);
			if (capture.bytes < VOICE_MIN_BYTES) {
				stop(false);
				if (!flushed) onError("chat.voiceFailed");
				return;
			}
			// finish() is bounded by the recognizer's deadline. Avoid replaying a long clip in real time.
			const text = flushed ? (await recognition?.finish())?.trim() : undefined;
			if (signal.aborted || current.current !== capture) return;
			if (
				(!flushed && capture.saveDraft) ||
				document.hidden ||
				path !== window.location.pathname ||
				generation !== chatCacheGeneration()
			) {
				stop(true);
				return;
			}
			if (!text) checkpoint(capture);
			current.current = null;
			activity.current?.(false);
			await send(text ? { text, nonce: recording.nonce } : recording, signal);
		} catch {
			if (current.current === capture) stop(true);
			else if (mounted.current && !signal.aborted) onError("chat.recordingFailed");
		} finally {
			if (recognition) signal.removeEventListener("abort", recognition.stop);
			recognition?.stop();
			if (operation.current === controller) operation.current = undefined;
			if (mounted.current && !current.current) setPhase("idle");
		}
	}

	return {
		phase,
		wave,
		start,
		finish,
		cancel: () => stop(false),
		interrupt: () => stop(true),
		seconds,
		fallback,
		atLimit: seconds * bytesPerSecond >= VOICE_MAX_BYTES,
	};
}
