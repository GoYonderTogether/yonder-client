import { expect, test } from "vitest";
import { audioPeaks, timelinePeaks } from "./meeting-audio-peaks.ts";

test("measures the actual absolute amplitude across channels, including silence", () => {
	const channels = [new Float32Array([0, 0.25, -0.5, 0]), new Float32Array([0, -0.75, 0.25, 0])];
	expect(
		audioPeaks({
			length: 4,
			numberOfChannels: 2,
			getChannelData: (channel) => channels[channel] ?? new Float32Array(0),
		}),
	).toEqual([0, 0.75, 0.5, 0]);
});

test("undecoded audio is not presented as silence", () => {
	const timeline = [
		{ index: 0, start: 0, durationMs: 1000 },
		{ index: 1, start: 1000, durationMs: 1000 },
	];
	const waveform = timelinePeaks(timeline, new Map([[0, [0, 0.5]]]), 2000);
	expect(waveform.slice(0, 36)).toEqual(Array(36).fill(0));
	expect(waveform.slice(36, 72)).toEqual(Array(36).fill(0.5));
	expect(waveform.slice(72)).toEqual(Array(72).fill(null));
});
