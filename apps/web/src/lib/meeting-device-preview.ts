import { ApiError, NetworkError } from "@yonder/api-client";
import { invokeMeetingRecorder } from "./meeting-recorder.ts";
import type { VoiceSentence } from "./voice-transcript.ts";

type Frame = { startMs: number; pcm: ArrayBuffer };
type Caption = { startMs: number; endMs: number; text: string };
type Hypothesis = Caption & { finalResult: boolean };
type Save = (id: string, caption: Caption, signal: AbortSignal) => Promise<{ durableThroughMs: number }>;
export type DeviceRecognizer = {
	start: () => Promise<boolean>;
	feed: (frame: Frame) => Promise<Hypothesis[]>;
	stop: (flush: boolean) => Promise<Hypothesis[]>;
	recoverTail?: (frames: readonly Frame[], afterMs: number) => Promise<Hypothesis[]>;
	save: Save;
};

const BYTES_PER_MS = 32;
const BATCH_MS = 10_000;
const MAX_BACKLOG_MS = 24_000;

export function nativeRecognizer(ownerId: string, readerId: string, save: Save): DeviceRecognizer {
	const reader = { ownerId, readerId };
	let batch = false;
	let canRecover = false;
	let streaming = false;
	let ended = false;
	let batchStart = 0;
	let length = 0;
	const chunks: Uint8Array[] = [];
	const release = () => invokeMeetingRecorder("edge_stop", { ...reader, flush: false }).catch(() => {});
	async function decodeBatch(): Promise<Hypothesis[]> {
		if (!length) return [];
		const pcm = new Uint8Array(length);
		let offset = 0;
		for (const chunk of chunks) {
			pcm.set(chunk, offset);
			offset += chunk.byteLength;
		}
		chunks.length = 0;
		length = 0;
		// A generative decoder can invent words on pure silence.
		const samples = new Int16Array(pcm.buffer);
		let loud = 0;
		for (const sample of samples) if (Math.abs(sample) >= 512) loud++;
		if (loud < 1600) return [];
		const text = (await invokeMeetingRecorder<string>("edge_transcribe", { ownerId, pcm: Array.from(pcm) })).trim();
		const endMs = Math.round(batchStart + pcm.byteLength / BYTES_PER_MS);
		return text ? [{ text, startMs: batchStart, endMs, finalResult: true }] : [];
	}
	return {
		save,
		async start() {
			const status = await invokeMeetingRecorder<{ streaming: boolean; batch: boolean }>("edge_status", { ownerId });
			if (ended) return false;
			canRecover = status.batch;
			if (status.streaming) {
				streaming = await invokeMeetingRecorder<boolean>("edge_start", reader);
				if (ended || !streaming) await release();
				if (streaming) return !ended;
			}
			batch = status.batch && !ended;
			return batch;
		},
		async feed({ startMs, pcm }) {
			if (batch) {
				if (!length) batchStart = Math.round(startMs);
				chunks.push(new Uint8Array(pcm));
				length += pcm.byteLength;
				return length >= BATCH_MS * BYTES_PER_MS ? decodeBatch() : [];
			}
			return invokeMeetingRecorder<Hypothesis[]>("edge_feed", {
				...reader,
				startMs: Math.round(startMs),
				pcm: Array.from(new Uint8Array(pcm)),
			});
		},
		async recoverTail(frames, afterMs) {
			// A capable desktop can try the unrecognized end of its own recording after
			// releasing the streaming engine. Never replace a confirmed turn or send silence.
			if (!canRecover || !streaming || !frames.length) return [];
			const first = frames[0];
			if (!first || first.startMs > afterMs + 5) return [];
			batchStart = Math.max(afterMs, Math.round(first.startMs));
			for (const frame of frames) {
				const skip = Math.max(0, Math.round((batchStart - frame.startMs) * 16) * 2);
				if (skip >= frame.pcm.byteLength) continue;
				const remaining = new Uint8Array(frame.pcm, skip);
				if (length + remaining.byteLength > BYTES_PER_MS * 30_000) return [];
				chunks.push(remaining);
				length += remaining.byteLength;
			}
			if (length < BYTES_PER_MS * 2_000) return [];
			return decodeBatch();
		},
		async stop(flush) {
			ended = true;
			if (batch) return flush ? decodeBatch() : [];
			return streaming ? invokeMeetingRecorder<Hypothesis[]>("edge_stop", { ...reader, flush }) : [];
		},
	};
}

class PreviewTimeout extends Error {}

async function bounded<T>(work: Promise<T>, ms: number): Promise<T> {
	let timeout: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			work,
			new Promise<never>((_, reject) => {
				timeout = setTimeout(() => reject(new PreviewTimeout("device_preview_timeout")), ms);
			}),
		]);
	} finally {
		clearTimeout(timeout);
	}
}

// Neither inference nor a slow web request is allowed to hold the native audio reader. Keep
// an ordered, bounded inference lane and a separate lane for committing confirmed text.
export function startDevicePreview(
	device: DeviceRecognizer,
	emit: (sentence: VoiceSentence) => void,
	ack: (throughMs: number) => void,
	discard: () => void,
) {
	let active = true;
	let closing = false;
	let pendingMs = 0;
	let lastEnd = -1;
	let serial = 0;
	let meetingId: string | undefined;
	let sending: Promise<void> | undefined;
	let retryAt = 0;
	let delay = 1000;
	let upload: AbortController | undefined;
	const finals: Array<Caption & { sentenceId: number }> = [];
	function abandon() {
		if (!active) return;
		active = false;
		upload?.abort();
		finals.length = 0;
		discard();
		if (!closing) void device.stop(false).catch(() => {});
	}
	function sync() {
		const id = meetingId;
		if (!active || sending || !id || !finals.length || (!closing && performance.now() < retryAt)) return;
		sending = (async () => {
			while (active && finals.length) {
				const item = finals[0];
				if (!item) return;
				const { startMs, endMs, text } = item;
				upload = new AbortController();
				const result = await bounded(device.save(id, { startMs, endMs, text }, upload.signal), 5000);
				upload = undefined;
				if (!active) return;
				if (!Number.isSafeInteger(result.durableThroughMs) || result.durableThroughMs < endMs)
					throw new Error("device_caption_not_saved");
				finals.shift();
				delay = 1000;
				retryAt = 0;
				ack(result.durableThroughMs);
				emit({ ...item, final: true });
			}
		})()
			.catch((error: unknown) => {
				if (error instanceof PreviewTimeout) upload?.abort();
				if (!active) return;
				if (
					!closing &&
					(error instanceof PreviewTimeout ||
						error instanceof NetworkError ||
						(error instanceof ApiError && (error.status >= 500 || error.status === 408 || error.status === 429)))
				) {
					// Keep previewing offline. The next capture tick retries in order, including
					// the case where the first response was lost after a successful insert.
					retryAt = performance.now() + delay;
					delay = Math.min(15_000, delay * 2);
					return;
				}
				abandon();
			})
			.finally(() => {
				sending = undefined;
				if (active && finals.length) sync();
			});
	}
	function accept(rows: Hypothesis[]) {
		if (!active) return;
		for (const { startMs, endMs, text, finalResult } of rows) {
			if (!text.trim()) continue;
			if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < lastEnd || endMs <= startMs)
				throw new Error("device_caption_order");
			const item = { startMs, endMs, text: text.trim(), sentenceId: serial };
			// Keep unacknowledged turns provisional, so cloud replay can replace them on failure.
			emit({ ...item, final: false });
			if (finalResult) {
				lastEnd = endMs;
				serial++;
				finals.push(item);
				if (finals.length > 1200) throw new Error("device_caption_backlog");
			}
		}
		sync();
	}
	let work = bounded(device.start(), 3000)
		.then((available) => {
			if (!available) abandon();
		})
		.catch(abandon);
	return {
		get active() {
			return active;
		},
		abandon,
		bind(id: string) {
			if (meetingId && meetingId !== id) {
				abandon();
				return;
			}
			meetingId = id;
			sync();
		},
		push(frame: Frame) {
			if (!active) return;
			const duration = frame.pcm.byteLength / BYTES_PER_MS;
			pendingMs += duration;
			if (pendingMs > MAX_BACKLOG_MS) {
				abandon();
				return;
			}
			work = work
				.then(async () => {
					if (active) accept(await bounded(device.feed(frame), BATCH_MS));
					pendingMs -= duration;
				})
				.catch(abandon);
		},
		async finish(tail: readonly Frame[]) {
			try {
				await bounded(work, 2400);
				if (!active) return false;
				closing = true;
				accept(await bounded(device.stop(true), 2500));
				if (meetingId && device.recoverTail && tail.length) {
					// Best effort only. A missing optional model must not undo confirmed text.
					const repaired = await bounded(device.recoverTail(tail, Math.max(lastEnd, 0)), 5000).catch(() => []);
					accept(repaired);
				}
				await bounded(sending ?? Promise.resolve(), 2500);
				if (finals.length) abandon();
			} catch {
				abandon();
			}
			return active;
		},
	};
}
