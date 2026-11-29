export const MEETING_RATE = 16000;
export const MEETING_PART_MS = 4000;
const PCM16_HEADER_BYTES = 44;

export function pcm16WavDurationMs(byteLength: number): number {
	return Math.ceil(((byteLength - PCM16_HEADER_BYTES) * 1000) / (MEETING_RATE * 2));
}

export function pcm16WavHeader(byteLength: number): Uint8Array<ArrayBuffer> {
	const header = new Uint8Array(PCM16_HEADER_BYTES);
	const view = new DataView(header.buffer);
	header.set(new TextEncoder().encode("RIFF"), 0);
	header.set(new TextEncoder().encode("WAVEfmt "), 8);
	header.set(new TextEncoder().encode("data"), 36);
	view.setUint32(4, byteLength + PCM16_HEADER_BYTES - 8, true);
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, MEETING_RATE, true);
	view.setUint32(28, MEETING_RATE * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	view.setUint32(40, byteLength, true);
	return header;
}
