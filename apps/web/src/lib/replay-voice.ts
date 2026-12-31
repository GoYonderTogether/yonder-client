import { startVoiceTranscript } from "./voice-transcript.ts";

const FRAME_MS = 100;
const FRAME_BYTES = 32 * FRAME_MS;

/** Replay saved PCM through one recognition session at the same rate as microphone input. */
export async function replayVoice(
	pcm: Blob,
	openSocket: () => WebSocket,
	signal: AbortSignal,
	onText: (text: string) => void = () => {},
	conversationId?: string,
): Promise<string> {
	signal.throwIfAborted();
	if (!pcm.size || pcm.size % 2) throw new Error("voice_audio_invalid");
	const stream = startVoiceTranscript(openSocket, onText, undefined, conversationId, "hold");
	signal.addEventListener("abort", stream.stop, { once: true });
	let closed = false;
	void stream.result.then(() => {
		closed = true;
	});
	try {
		if (await stream.ready) {
			// Compensate for slow reads and timer drift on long clips without bursting after a suspended tab.
			let next = performance.now();
			for (let offset = 0; offset < pcm.size && !closed; offset += FRAME_BYTES) {
				signal.throwIfAborted();
				const data = await pcm.slice(offset, offset + FRAME_BYTES).arrayBuffer();
				stream.frame(data);
				if (offset + FRAME_BYTES < pcm.size) {
					const now = performance.now();
					next = Math.max(next + FRAME_MS, now);
					await new Promise((resolve) => setTimeout(resolve, next - now));
				}
			}
		}
		const text = await stream.finish();
		signal.throwIfAborted();
		if (text === undefined) throw new Error("voice_text_unavailable");
		return text;
	} finally {
		signal.removeEventListener("abort", stream.stop);
		stream.stop();
	}
}

/** Older composer drafts saved one canonical PCM WAV per voice attachment. */
export async function savedVoicePcm(wav: Blob): Promise<Blob> {
	if (wav.size <= 44) throw new Error("voice_audio_invalid");
	const header = new DataView(await wav.slice(0, 44).arrayBuffer());
	if (
		header.getUint32(0) !== 0x52494646 ||
		header.getUint32(8) !== 0x57415645 ||
		header.getUint32(12) !== 0x666d7420 ||
		header.getUint32(36) !== 0x64617461 ||
		header.getUint32(4, true) + 8 !== wav.size ||
		header.getUint32(16, true) !== 16 ||
		header.getUint16(20, true) !== 1 ||
		header.getUint16(22, true) !== 1 ||
		header.getUint32(24, true) !== 16000 ||
		header.getUint32(28, true) !== 32000 ||
		header.getUint16(32, true) !== 2 ||
		header.getUint16(34, true) !== 16 ||
		header.getUint32(40, true) !== wav.size - 44
	) {
		throw new Error("voice_audio_invalid");
	}
	return wav.slice(44);
}
