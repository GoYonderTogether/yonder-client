import { MEETING_RATE } from "./browser-meeting-wav.ts";

export type ChatVoice = { nonce: string; parts: Blob[]; text?: string };

const bytesPerMs = (MEETING_RATE * 2) / 1000;
export const VOICE_CHECKPOINT_BYTES = 30_000 * bytesPerMs;
export const VOICE_MAX_BYTES = 600_000 * bytesPerMs;
export const VOICE_MIN_BYTES = 150 * bytesPerMs;
export const voiceBytes = (recording: ChatVoice) => recording.parts.reduce((total, part) => total + part.size, 0);
export const voiceDuration = (recording: ChatVoice) => Math.ceil(voiceBytes(recording) / bytesPerMs);
