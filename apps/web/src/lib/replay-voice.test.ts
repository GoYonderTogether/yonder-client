import { afterEach, expect, test, vi } from "vitest";
import { replayVoice } from "./replay-voice.ts";

const start = vi.hoisted(() => vi.fn());
vi.mock("./voice-transcript.ts", () => ({ startVoiceTranscript: start }));
afterEach(() => vi.useRealTimers());

test("a full ten-minute draft replays in one held session despite per-frame overhead", async () => {
	vi.useFakeTimers();
	let sent = 0;
	const frame = vi.fn((data: ArrayBuffer) => {
		sent += data.byteLength;
		vi.advanceTimersByTime(5);
	});
	const audio = new Blob([new Uint8Array(600 * 32000)]);
	const socket = vi.fn();
	start.mockReturnValue({
		ready: Promise.resolve(true),
		result: new Promise(() => {}),
		frame,
		finish: () => "完整",
		stop: vi.fn(),
	});
	const pending = replayVoice(audio, socket, new AbortController().signal, undefined, "private");
	await vi.advanceTimersByTimeAsync(600000);
	expect(sent).toBe(audio.size);
	expect(await pending).toBe("完整");
	expect(start).toHaveBeenCalledWith(socket, expect.any(Function), undefined, "private", "hold");
});

test("a disconnected replay never returns a partial transcript", async () => {
	const stop = vi.fn();
	start.mockReturnValue({
		ready: Promise.resolve(true),
		result: Promise.resolve(undefined),
		frame: vi.fn(),
		finish: () => undefined,
		stop,
	});
	await expect(replayVoice(new Blob(["abcd"]), vi.fn(), new AbortController().signal)).rejects.toThrow(
		"voice_text_unavailable",
	);
	expect(stop).toHaveBeenCalled();
});
