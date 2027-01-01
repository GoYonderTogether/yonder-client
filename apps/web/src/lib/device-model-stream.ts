import { type DeviceRelayFailure, MAX_PART_BYTES } from "./device-local-wire.ts";

const MAX_TOTAL = 2 * 1024 * 1024;
const LEGACY_MAX_PARTS = 2048;
const utf8 = new TextEncoder();

/** Keep complete SSE frames together. A failed or ambiguous write must never be replayed. */
export function deviceModelStream(
	sendPart: (seq: number, part: string) => Promise<void>,
	onFailure: (error: DeviceRelayFailure) => void,
	streamIdle = false,
) {
	let pending = "";
	let bytes = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let writing = Promise.resolve();
	let total = 0;
	let seq = 0;
	let stopped = false;
	let ending = false;

	function stop() {
		stopped = true;
		pending = "";
		clearTimeout(timer);
	}

	function fail(error: DeviceRelayFailure) {
		if (stopped) return;
		stop();
		onFailure(error);
	}

	function flush() {
		if (!pending) return;
		clearTimeout(timer);
		timer = undefined;
		const part = pending;
		pending = "";
		bytes = 0;
		writing = writing.then(async () => {
			if (stopped) return;
			if (!streamIdle && seq >= LEGACY_MAX_PARTS) return fail("part_count");
			try {
				await sendPart(seq, part);
				if (!stopped) seq++;
			} catch {
				fail("connection_interrupted");
			}
		});
	}

	function append(data: string, immediate: boolean) {
		const size = utf8.encode(data).length;
		if (!size) return fail("invalid_response");
		if (size > MAX_PART_BYTES) return fail("frame_bytes");
		if (total + size > MAX_TOTAL) return fail("total_bytes");
		if (bytes + size > MAX_PART_BYTES) flush();
		total += size;
		pending += data;
		bytes += size;
		if (immediate || bytes === MAX_PART_BYTES) flush();
		else timer ??= setTimeout(flush, 64);
	}

	return {
		push(data: string) {
			if (!stopped && !ending) append(data, !total);
		},
		/** The terminal is a separate final part, withheld by the server until the ordered end. */
		async finish(last?: string): Promise<number | null> {
			if (stopped || ending) return null;
			ending = true;
			flush();
			if (last !== undefined) append(last, true);
			await writing;
			if (stopped) return null;
			stop();
			return seq;
		},
		count: () => seq,
		bytes: () => total,
		stop,
	};
}
