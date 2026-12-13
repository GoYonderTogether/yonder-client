import { chatCacheGeneration, readChatCache, updateChatCache } from "@yonder/ui-data";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
	type ChatVoice,
	VOICE_CHECKPOINT_BYTES,
	VOICE_MAX_BYTES,
	VOICE_MIN_BYTES,
	voiceBytes,
	voiceDuration,
} from "../lib/chat-voice.ts";
import { replayVoice } from "../lib/replay-voice.ts";
import { voiceMicrophone, voiceWorklet } from "../lib/voice-input.ts";
import { startVoiceTranscript } from "../lib/voice-transcript.ts";

type Phase = "loading" | "idle" | "starting" | "held" | "saved" | "transcribing";
type Capture = {
	recording: ChatVoice;
	generation: number;
	bytes: number;
	pending: ArrayBuffer[];
	pendingBytes: number;
	path: string;
	context?: AudioContext;
	stream?: MediaStream;
	node?: AudioWorkletNode;
	recognition?: ReturnType<typeof startVoiceTranscript>;
	flush?: () => void;
};

function release(capture: Capture) {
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
	scope,
	pendingPermission,
	onError,
	onActivityChange,
	knownNonce,
	openVoiceSocket,
}: {
	visible: boolean;
	scope: string;
	pendingPermission: () => Promise<void> | undefined;
	onError: (key: string) => void;
	onActivityChange?: ((active: boolean) => void) | undefined;
	openVoiceSocket?: (() => WebSocket) | undefined;
	knownNonce?: ((nonce: string) => boolean) | undefined;
}) {
	const key = `chat-voice:${scope}`;
	const [phase, setPhase] = useState<Phase>("loading");
	const [duration, setDuration] = useState(0);
	const current = useRef<Capture | null>(null);
	const prepared = useRef<ReturnType<typeof prepareAudio> | null>(null);
	const wave = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!visible || !globalThis.AudioWorkletNode || !globalThis.AudioContext) return;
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
	const restored = useRef<ChatVoice | undefined>(undefined);
	const mounted = useRef(false);
	const operation = useRef<AbortController | undefined>(undefined);
	const callbacks = useRef({ onError, onActivityChange });
	callbacks.current = { onError, onActivityChange };

	const persist = useCallback(
		(recording: ChatVoice, generation: number) => {
			if (generation !== chatCacheGeneration()) return;
			const saved = { ...recording, parts: [...recording.parts] };
			return updateChatCache<ChatVoice>(
				key,
				(value) => (!value || value.nonce === saved.nonce ? saved : value),
				generation,
			);
		},
		[key],
	);

	const discard = useCallback(
		(recording: ChatVoice, generation = chatCacheGeneration()) => {
			return updateChatCache<ChatVoice>(
				key,
				(old) => (old?.nonce === recording.nonce ? undefined : old),
				generation,
			).then(() => {
				if (restored.current?.nonce === recording.nonce) restored.current = undefined;
			});
		},
		[key],
	);

	const end = useCallback(
		(capture: Capture, keep: boolean) => {
			if (current.current !== capture) return;
			current.current = null;
			capture.flush?.();
			capture.recognition?.stop();
			release(capture);
			callbacks.current.onActivityChange?.(false);
			if (keep && capture.bytes >= VOICE_MIN_BYTES) {
				checkpoint(capture);
				restored.current = capture.recording;
				void persist(capture.recording, capture.generation)?.catch(() => {
					if (mounted.current) callbacks.current.onError("chat.cacheFailed");
				});
			} else {
				restored.current = undefined;
				void discard(capture.recording, capture.generation).catch(() => {
					if (mounted.current) callbacks.current.onError("chat.cacheFailed");
				});
			}
			if (mounted.current) {
				setPhase(restored.current ? "saved" : "idle");
			}
		},
		[discard, persist],
	);

	const interrupt = useCallback(() => {
		operation.current?.abort();
		const capture = current.current;
		if (capture) end(capture, capture.bytes >= VOICE_CHECKPOINT_BYTES);
	}, [end]);

	useLayoutEffect(() => {
		mounted.current = true;
		let active = true;
		const generation = chatCacheGeneration();
		const hidden = () => {
			if (document.hidden) interrupt();
		};
		document.addEventListener("visibilitychange", hidden);
		window.addEventListener("pagehide", interrupt);
		void readChatCache<ChatVoice>(key).then(
			(recording) => {
				if (!active || chatCacheGeneration() !== generation) return;
				restored.current = recording;
				setDuration(recording ? voiceDuration(recording) : 0);
				setPhase(recording ? "saved" : "idle");
			},
			() => {
				if (!active) return;
				setPhase("idle");
			},
		);
		return () => {
			interrupt();
			active = false;
			mounted.current = false;
			document.removeEventListener("visibilitychange", hidden);
			window.removeEventListener("pagehide", interrupt);
		};
	}, [interrupt, key]);

	async function start(preparedContext?: AudioContext) {
		if (current.current || operation.current || !mounted.current || restored.current) {
			void preparedContext?.close().catch(() => {});
			return;
		}
		if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioContext || !globalThis.AudioWorkletNode) {
			void preparedContext?.close().catch(() => {});
			onError("chat.voiceUnsupported");
			return;
		}
		const recording = { nonce: crypto.randomUUID(), parts: [] };
		const capture: Capture = {
			recording,
			generation: chatCacheGeneration(),
			bytes: 0,
			pending: [],
			pendingBytes: 0,
			path: window.location.pathname,
		};
		current.current = capture;
		setDuration(0);
		setPhase("starting");
		onError("");
		onActivityChange?.(true);
		try {
			const microphone = (async () => {
				const permission = pendingPermission();
				if (permission) await permission;
				if (current.current !== capture) return;
				const stream = await navigator.mediaDevices.getUserMedia({ audio: voiceMicrophone });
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
			if (!stream || current.current !== capture) return;
			const node = new AudioWorkletNode(context, "voice-input", { processorOptions: { firstFrameSamples: 320 } });
			capture.node = node;
			const interrupted = () => {
				if (current.current !== capture) return;
				end(capture, capture.bytes >= VOICE_CHECKPOINT_BYTES);
			};
			stream.getAudioTracks().forEach((track) => {
				track.onended = interrupted;
			});
			context.onstatechange = () => {
				if (context.state !== "running") interrupted();
			};
			node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer | "flushed">) => {
				if (current.current !== capture) return;
				if (data === "flushed") {
					capture.flush?.();
					return;
				}
				const capacity = VOICE_MAX_BYTES - capture.bytes;
				const frame = data.byteLength > capacity ? data.slice(0, capacity) : data;
				if (!frame.byteLength) return;
				// First 20 ms prove that the audio thread is actually delivering PCM.
				if (!capture.bytes && !operation.current) setPhase("held");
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
				capture.bytes += frame.byteLength;
				capture.pending.push(frame);
				capture.pendingBytes += frame.byteLength;
				if (capture.pendingBytes >= VOICE_CHECKPOINT_BYTES) {
					checkpoint(capture);
					void persist(capture.recording, capture.generation)?.catch(() => {
						if (mounted.current) callbacks.current.onError("chat.cacheFailed");
					});
				}
				setDuration(Math.floor(capture.bytes / 32_000) * 1000);
				if (operation.current) return;
				if (capture.bytes >= VOICE_MAX_BYTES) end(capture, true);
			};
			context.createMediaStreamSource(stream).connect(node).connect(context.destination);
			if (openVoiceSocket) capture.recognition = startVoiceTranscript(openVoiceSocket, () => {});
		} catch (error) {
			if (current.current !== capture) return;
			onError(
				error instanceof DOMException && error.name === "NotAllowedError"
					? "chat.microphoneDenied"
					: "chat.recordingFailed",
			);
			end(capture, false);
		}
	}

	const acceptedRecording =
		phase === "saved" && restored.current && knownNonce?.(restored.current.nonce) ? restored.current : undefined;
	useLayoutEffect(() => {
		if (!acceptedRecording) return;
		void discard(acceptedRecording).then(
			() => {
				if (mounted.current && !current.current && !operation.current) setPhase("idle");
			},
			() => callbacks.current.onError("chat.cacheFailed"),
		);
	}, [acceptedRecording, discard]);

	async function finish(send: (text: string, nonce: string) => Promise<unknown>) {
		const capture = current.current;
		const recording = capture?.recording ?? restored.current;
		if (!recording || operation.current) return;
		const path = capture?.path ?? window.location.pathname;
		if (capture && path !== window.location.pathname) {
			interrupt();
			return;
		}
		const controller = new AbortController();
		operation.current = controller;
		onError("");
		setPhase("transcribing");
		const generation = capture?.generation ?? chatCacheGeneration();
		const stop = capture?.recognition?.stop;
		if (stop) controller.signal.addEventListener("abort", stop, { once: true });
		try {
			let flushed = false;
			if (capture?.node) {
				flushed = await new Promise<boolean>((resolve) => {
					const fallback = setTimeout(() => resolve(false), 250);
					capture.flush = () => {
						clearTimeout(fallback);
						resolve(true);
					};
					capture.node?.port.postMessage("flush");
				});
			}
			if (!mounted.current || (capture && current.current !== capture)) return;
			if (capture) {
				checkpoint(capture);
				current.current = null;
				release(capture);
				callbacks.current.onActivityChange?.(false);
			}
			if (voiceBytes(recording) < VOICE_MIN_BYTES) {
				await discard(recording, generation);
				return;
			}
			restored.current = recording;
			const final = flushed ? capture?.recognition?.finish() : undefined;
			if (!final) stop?.();
			const saved = await persist(recording, generation);
			if (saved?.nonce !== recording.nonce) throw new Error("voice_draft_changed");
			controller.signal.throwIfAborted();
			const live = await final;
			if (!openVoiceSocket) throw new Error("voice_text_unavailable");
			const text = (
				recording.text ??
				live ??
				(await replayVoice(new Blob(recording.parts), openVoiceSocket, controller.signal))
			).trim();
			if (!text) throw new Error("voice_text_empty");
			// Keep the nonce and final text together through retries. No audio attachment leaves this path.
			recording.text = text;
			const ready = await persist(recording, generation);
			controller.signal.throwIfAborted();
			if (
				ready?.nonce !== recording.nonce ||
				chatCacheGeneration() !== generation ||
				document.hidden ||
				path !== window.location.pathname
			)
				return;
			await send(text, recording.nonce);
			await discard(recording, generation);
		} catch {
			if (mounted.current && !controller.signal.aborted)
				callbacks.current.onError(recording.text ? "chat.sendPreserved" : "chat.dictationFailed");
		} finally {
			if (stop) controller.signal.removeEventListener("abort", stop);
			stop?.();
			if (operation.current === controller) operation.current = undefined;
			if (mounted.current && !current.current) setPhase(restored.current ? "saved" : "idle");
		}
	}

	function cancel() {
		const capture = current.current;
		if (capture) end(capture, false);
		else if (restored.current) {
			callbacks.current.onError("");
			void discard(restored.current).then(
				() => {
					if (mounted.current) setPhase("idle");
				},
				() => callbacks.current.onError("chat.cacheFailed"),
			);
		}
	}

	return {
		phase,
		wave,
		duration,
		start,
		finish,
		cancel,
	};
}
