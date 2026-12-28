import { useApi } from "@yonder/ui-data";
import { useCallback, useEffect, useRef, useState } from "react";
import { voiceMicrophone, voiceWorklet } from "../lib/voice-input.ts";
import { startVoiceTranscript } from "../lib/voice-transcript.ts";

const MAX_LISTENING_MS = 120_000;
const FLUSH_MS = 250;

type Session = {
	onEnd: ((error?: string) => void) | undefined;
	transcript?: ReturnType<typeof startVoiceTranscript>;
	stream?: MediaStream;
	context?: AudioContext;
	node?: AudioWorkletNode;
	finishing: boolean;
	resolve: () => void;
	done: Promise<void>;
	timer?: ReturnType<typeof setTimeout>;
	cleanup?: () => void;
};

const releaseAudio = (s: Session) => {
	s.node?.disconnect();
	delete s.node;
	for (const track of s.stream?.getTracks() ?? []) {
		track.onended = null;
		track.stop();
	}
	delete s.stream;
	if (s.context) {
		s.context.onstatechange = null;
		void s.context.close().catch(() => {});
	}
	delete s.context;
};

export function useVoiceInput(scope: string, conversationId?: string) {
	const api = useApi();
	const [isListening, setListening] = useState(false);
	const current = useRef<Session | null>(null);

	const end = useCallback((s: Session, error?: string) => {
		if (current.current !== s) return;
		current.current = null;
		clearTimeout(s.timer);
		s.cleanup?.();
		releaseAudio(s);
		s.transcript?.stop();
		setListening(false);
		s.resolve();
		s.onEnd?.(error);
	}, []);
	const cancel = useCallback(() => {
		if (current.current) end(current.current);
	}, [end]);
	useEffect(() => {
		if (!scope) return;
		return cancel;
	}, [scope, cancel]);
	const finish = useCallback(() => {
		const s = current.current;
		if (!s) return Promise.resolve();
		if (s.finishing) return s.done;
		s.finishing = true;
		setListening(false);
		clearTimeout(s.timer);
		if (!s.node) end(s);
		else {
			// Keep the source alive until the worklet flushes its last PCM frame.
			s.timer = setTimeout(() => end(s, "chat.voiceFailed"), FLUSH_MS);
			s.node.port.postMessage("flush");
		}
		return s.done;
	}, [end]);
	const start = useCallback(
		async (onText: (text: string) => void, onEnd?: Session["onEnd"]) => {
			if (current.current) return;
			let resolve = () => {};
			const done = new Promise<void>((settle) => {
				resolve = settle;
			});
			const s: Session = { finishing: false, resolve, done, onEnd };
			current.current = s;
			setListening(true);
			const interrupt = () => end(s, "chat.voiceInterrupted");
			try {
				if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioContext || !globalThis.AudioWorkletNode)
					return end(s, "chat.voiceUnsupported");
				const context = new AudioContext();
				s.context = context;
				const hide = () => {
					if (document.hidden) interrupt();
				};
				document.addEventListener("visibilitychange", hide);
				window.addEventListener("pagehide", interrupt);
				s.cleanup = () => {
					document.removeEventListener("visibilitychange", hide);
					window.removeEventListener("pagehide", interrupt);
				};
				const blob = URL.createObjectURL(new Blob([voiceWorklet], { type: "text/javascript" }));
				const microphone = navigator.mediaDevices.getUserMedia({ audio: voiceMicrophone }).then((stream) => {
					if (current.current === s) s.stream = stream;
					else for (const track of stream.getTracks()) track.stop();
					return stream;
				});
				const [stream] = await Promise.all([
					microphone,
					context.resume(),
					context.audioWorklet.addModule(blob).finally(() => URL.revokeObjectURL(blob)),
				]);
				if (current.current !== s) return;
				for (const track of stream.getAudioTracks()) track.onended = interrupt;
				context.onstatechange = () => {
					if (context.state !== "running" && !s.finishing) interrupt();
				};
				const node = new AudioWorkletNode(context, "voice-input", { processorOptions: { firstFrameSamples: 320 } });
				s.node = node;
				const transcript = startVoiceTranscript(api.openVoiceSocket, onText, undefined, conversationId);
				s.transcript = transcript;
				void transcript.result.then((text) => {
					if (text !== undefined) end(s);
					else if (transcript.failure === "connection") end(s, "chat.voiceConnectionLost");
					else if (transcript.failure === "timeout") end(s, "chat.voiceTimeout");
					else end(s, "chat.voiceFailed");
				});
				node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer | "flushed">) => {
					if (current.current !== s) return;
					if (data !== "flushed") transcript.frame(data);
					else if (s.finishing) {
						clearTimeout(s.timer);
						releaseAudio(s);
						void transcript.finish();
					}
				};
				s.timer = setTimeout(finish, MAX_LISTENING_MS);
				context.createMediaStreamSource(stream).connect(node).connect(context.destination);
			} catch (error) {
				if (error instanceof DOMException && error.name === "NotAllowedError") end(s, "chat.microphoneDenied");
				else if (error instanceof DOMException && (error.name === "NotReadableError" || error.name === "NotFoundError"))
					end(s, "chat.microphoneUnavailable");
				else end(s, "chat.voiceFailed");
			}
		},
		[api, end, finish, conversationId],
	);
	return { isListening, start, finish, cancel };
}
