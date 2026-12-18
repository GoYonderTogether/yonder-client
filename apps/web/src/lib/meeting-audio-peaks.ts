/** Peaks from audio WebAudio already decoded for playback. No independent audio read. */
export function audioPeaks(buffer: Pick<AudioBuffer, "numberOfChannels" | "length" | "getChannelData">) {
	const length = Math.min(64, buffer.length);
	const result = Array<number>(length).fill(0);
	for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
		const samples = buffer.getChannelData(channel);
		for (let i = 0; i < length; i++) {
			const end = Math.floor(((i + 1) * samples.length) / length);
			let max = result[i] ?? 0;
			for (let j = Math.floor((i * samples.length) / length); j < end; j++) {
				max = Math.max(max, Math.abs(samples[j] ?? 0));
			}
			result[i] = max;
		}
	}
	return result;
}

export function timelinePeaks(
	timeline: readonly { index: number; start: number; durationMs: number }[],
	decoded: ReadonlyMap<number, number[]>,
	duration: number,
): (number | null)[] {
	if (!decoded.size || !duration) return [];
	const peaks = Array<number | null>(144).fill(null);
	for (const part of timeline) {
		const values = decoded.get(part.index);
		if (!values?.length) continue;
		for (let n = 0; n < values.length; n++) {
			const start = Math.floor((144 * (part.start + (n / values.length) * part.durationMs)) / duration);
			const end = Math.min(
				144,
				Math.ceil((144 * (part.start + ((n + 1) / values.length) * part.durationMs)) / duration),
			);
			for (let i = start; i < end; i++) peaks[i] = Math.max(peaks[i] ?? 0, values[n] ?? 0);
		}
	}
	return peaks;
}
