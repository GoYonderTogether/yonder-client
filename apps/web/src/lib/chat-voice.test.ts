import { expect, test } from "vitest";
import { VOICE_MAX_BYTES, voiceBytes, voiceDuration, voiceFiles } from "./chat-voice.ts";

test("recovered dictation counts all PCM checkpoints including an incomplete final millisecond", () => {
	const recording = { nonce: "voice-nonce", parts: [new Blob([new Uint8Array(48)]), new Blob([new Uint8Array(32)])] };
	expect(voiceBytes(recording)).toBe(80);
	expect(voiceDuration(recording)).toBe(3);
});

test("ten minutes of raw speech fit three 16 kHz WAV attachments without losing samples", async () => {
	const parts = voiceFiles({ nonce: "long", parts: [new Blob([new ArrayBuffer(VOICE_MAX_BYTES)])] });
	expect(parts.map((file) => file.size - 44)).toEqual([7680000, 7680000, 3840000]);
	for (const file of parts) {
		expect(file.type).toBe("audio/wav");
		const wav = new DataView(await file.slice(0, 44).arrayBuffer());
		expect(wav.getUint32(24, true)).toBe(16000);
		expect(wav.getUint32(40, true)).toBe(file.size - 44);
	}
});
