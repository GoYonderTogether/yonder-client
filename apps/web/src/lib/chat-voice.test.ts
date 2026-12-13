import { expect, test } from "vitest";
import { voiceBytes, voiceDuration } from "./chat-voice.ts";

test("recovered dictation counts all PCM checkpoints including an incomplete final millisecond", () => {
	const recording = { nonce: "voice-nonce", parts: [new Blob([new Uint8Array(48)]), new Blob([new Uint8Array(32)])] };
	expect(voiceBytes(recording)).toBe(80);
	expect(voiceDuration(recording)).toBe(3);
});
