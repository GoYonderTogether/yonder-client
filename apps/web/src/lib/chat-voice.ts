import { MEETING_RATE, pcm16WavHeader } from "./browser-meeting-wav.ts";

export type ChatVoice = { nonce: string; parts: Blob[]; audioOnly?: true };

export type Spoken = ChatVoice | { text: string; nonce: string };

const bytesPerMs = (MEETING_RATE * 2) / 1000;
export const VOICE_CHECKPOINT_BYTES = 30_000 * bytesPerMs;
export const VOICE_MAX_BYTES = 600_000 * bytesPerMs;
export const VOICE_MIN_BYTES = 200 * bytesPerMs;
export const voiceBytes = (recording: ChatVoice) => recording.parts.reduce((total, part) => total + part.size, 0);
export const voiceDuration = (recording: ChatVoice) => Math.ceil(voiceBytes(recording) / bytesPerMs);

// Up to ten minutes of mono PCM, split into independently playable WAV files.
export function voiceFiles(recording: ChatVoice) {
	const pcm = new Blob(recording.parts);
	const limit = 240_000 * bytesPerMs;
	const files: File[] = [];
	for (let start = 0; start < pcm.size; start += limit) {
		const slice = pcm.slice(start, start + limit);
		files.push(new File([pcm16WavHeader(slice.size), slice], "voice.wav", { type: "audio/wav" }));
	}
	return files;
}
