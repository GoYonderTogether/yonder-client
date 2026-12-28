import { parseMeetingTranscript } from "@yonder/protocol";
import { MEETING_MAX_DURATION_MS } from "../features/meetings/meeting-resume.ts";
import { type DeviceRecognizer, startDevicePreview } from "./meeting-device-preview.ts";
import { startVoiceTranscript, type VoiceSentence } from "./voice-transcript.ts";

const POLL_MS = 80;
const RETRY_MS = 1_000;
const CLOCK_TOLERANCE_MS = 25;
const PCM_BYTES_PER_MS = 32;
const RETAINED_BYTES = PCM_BYTES_PER_MS * 30_000;
const HANDSHAKE_HEADROOM_BYTES = PCM_BYTES_PER_MS * 15_000;
const MAX_TICK_PACKETS = 64;
const UNACKNOWLEDGED_MS = 5_000;
// Include the server's upstream handshake window before draining final PCM.
export const STOP_DRAIN_MS = 18_000;

type Frame = { startMs: number; pcm: ArrayBuffer };
type Connection = {
	stream: ReturnType<typeof startVoiceTranscript>;
	nextMs: number;
	throughMs: number;
	ready: boolean;
};

const endMs = (frame: Frame) => frame.startMs + frame.pcm.byteLength / PCM_BYTES_PER_MS;

function audioPacket(packet: Uint8Array): Frame | undefined {
	if (packet.byteLength <= 4 || packet.byteLength % 2 || packet.byteLength > 64 * 1024 + 4) return;
	const startMs = new DataView(packet.buffer, packet.byteOffset, 4).getUint32(0, true);
	return { startMs, pcm: packet.slice(4).buffer };
}

/** Moves live microphone data only. Closing this reader never touches the durable audio queue. */
export function readMeetingPreview({
	read,
	device,
	preferCloud = false,
	cloudAvailable,
	discardDevice,
	release,
	meetingId,
	open,
	onSentence,
	onError,
}: {
	read: () => Promise<Uint8Array>;
	device?: DeviceRecognizer | undefined;
	preferCloud?: boolean;
	cloudAvailable?: () => boolean;
	discardDevice?: () => void;
	release: () => Promise<unknown>;
	meetingId: () => string | undefined;
	open: (id: string) => WebSocket;
	onSentence: (session: number, sentence: VoiceSentence) => void;
	onError: (reason: string | null) => void;
}) {
	let stopped = false;
	let timer: ReturnType<typeof setTimeout>;
	let connection: Connection | undefined;
	let pending: Promise<Uint8Array> | undefined;
	let lastEnd: number | undefined;
	let firstStart: number | undefined;
	let boundMeeting: string | undefined;
	// Unlike durable captions, this boundary includes speech already accepted by the
	// provider but still awaiting a final sentence. Never pay for that audio twice.
	let acceptedThroughMs = 0;
	let durableThroughMs = 0;
	let retryAt = 0;
	let retryDelay = RETRY_MS;
	let session = 0;
	let lastPacketAt = performance.now();
	let retryReason: string | null = null;
	let retainedBytes = 0;
	const retained: Frame[] = [];

	function forgetOldFrames() {
		// A ready socket may still be catching up. Keep unsent audio until forwarded, within the hard cap.
		while (retained[0]) {
			const end = endMs(retained[0]);
			const unsent = connection && end > connection.nextMs;
			const limit = unsent ? RETAINED_BYTES + HANDSHAKE_HEADROOM_BYTES : RETAINED_BYTES;
			if (end > Math.max(durableThroughMs, acceptedThroughMs) && retainedBytes <= limit) break;
			retainedBytes -= retained.shift()?.pcm.byteLength ?? 0;
		}
	}

	// During negotiation the recorder is already capturing. Queue frames in the
	// existing device pipeline, then select a single recognizer for this reader.
	const local = device
		? startDevicePreview(
				preferCloud
					? {
							...device,
							async start() {
								for (let attempt = 0; attempt < 20 && !stopped && !meetingId(); attempt++)
									await new Promise<void>((resolve) => setTimeout(resolve, POLL_MS));
								if (stopped || (meetingId() && cloudAvailable?.() === true)) return false;
								return device.start();
							},
						}
					: device,
				(sentence) => {
					if (!stopped) onError(null);
					onSentence(0, sentence);
				},
				(throughMs) => {
					durableThroughMs = Math.max(durableThroughMs, throughMs);
					forgetOldFrames();
				},
				() => discardDevice?.(),
				() => !!device.reopen || cloudAvailable?.() === false,
			)
		: undefined;

	function connectionLost(reason = "speech_stream_unavailable") {
		// Polls outpace the retry timer. A missing packet must not postpone a pending reconnect forever.
		if (!connection && retryReason) return;
		const peer = connection;
		connection = undefined;
		peer?.stream.stop();
		retryReason = reason;
		const blocked = reason.endsWith("_quota_exhausted") || reason === "speech_rate_limited";
		retryAt = performance.now() + (blocked ? 60_000 : retryDelay);
		if (!blocked) retryDelay = Math.min(15_000, retryDelay * 2);
		if (!stopped) onError(reason);
	}

	function retain(frame: Frame) {
		let gap = false;
		if (lastEnd !== undefined && endMs(frame) <= lastEnd) return;
		if (lastEnd !== undefined && frame.startMs < lastEnd - CLOCK_TOLERANCE_MS) {
			// The native reader can return a partially overlapping packet after a resume.
			frame.pcm = frame.pcm.slice(Math.round(((lastEnd - frame.startMs) * PCM_BYTES_PER_MS) / 2) * 2);
			frame.startMs = lastEnd;
		}
		if (lastEnd !== undefined && Math.abs(frame.startMs - lastEnd) <= CLOCK_TOLERANCE_MS) frame.startMs = lastEnd;
		else if (lastEnd !== undefined) {
			gap = true;
			connectionLost("speech_preview_gap");
			retained.length = 0;
			retainedBytes = 0;
		}
		firstStart ??= frame.startMs;
		lastEnd = endMs(frame);
		retained.push(frame);
		local?.push(frame, gap);
		retainedBytes += frame.pcm.byteLength;
		forgetOldFrames();
	}

	function sendAvailable(peer: Connection) {
		if (!peer.ready) return false;
		for (const frame of retained) {
			const end = endMs(frame);
			if (end <= peer.nextMs) continue;
			if (frame.startMs - peer.nextMs > CLOCK_TOLERANCE_MS) {
				connectionLost();
				return false;
			}
			if (end - peer.throughMs > UNACKNOWLEDGED_MS) return false;
			const skip = Math.max(0, Math.round(((peer.nextMs - frame.startMs) * PCM_BYTES_PER_MS) / 2) * 2);
			if (skip >= frame.pcm.byteLength) continue;
			peer.stream.frame(skip ? frame.pcm.slice(skip) : frame.pcm);
			peer.nextMs = end;
		}
		return true;
	}

	function connect(id: string, startMs: number) {
		const generation = ++session;
		retryReason = null;
		let rejection: string | undefined;
		const stream = startVoiceTranscript(
			() => open(id),
			() => {},
			{
				startMs,
				onError(reason) {
					rejection = reason;
				},
				onPosition(kind, position) {
					if (connection !== peer) return;
					if (position.durableThroughMs !== undefined) {
						if (position.durableThroughMs > durableThroughMs) retryDelay = RETRY_MS;
						durableThroughMs = Math.max(durableThroughMs, position.durableThroughMs);
						forgetOldFrames();
					}
					if (kind === "ready") {
						peer.ready = true;
						peer.nextMs = Math.max(startMs, position.startMs ?? startMs);
						peer.throughMs = peer.nextMs;
					}
					if (position.throughMs !== undefined)
						peer.throughMs = Math.max(peer.throughMs, Math.min(position.throughMs, peer.nextMs));
					acceptedThroughMs = Math.max(acceptedThroughMs, peer.throughMs);
					forgetOldFrames();
				},
				onSentence(sentence) {
					if (connection !== peer || (stopped && !sentence.final)) return;
					if (!stopped) onError(null);
					onSentence(generation, sentence);
				},
			},
		);
		const peer = { stream, nextMs: startMs, throughMs: startMs, ready: false };
		connection = peer;
		void stream.result.then(() => {
			if (connection === peer) connectionLost(rejection);
		});
	}

	function connectFromRetained(id: string) {
		const first = retained[0];
		if (!first || local?.rejected || cloudAvailable?.() === false) return;
		if (first.startMs > Math.max(durableThroughMs, acceptedThroughMs, firstStart ?? 0) + CLOCK_TOLERANCE_MS) {
			if (!stopped && !retryReason) onError("speech_preview_gap");
		}
		const next = Math.max(durableThroughMs, acceptedThroughMs, first.startMs);
		if (lastEnd !== undefined && lastEnd > next) connect(id, Math.ceil(next));
	}

	async function tick() {
		if (stopped) return;
		try {
			for (let drained = 0; !stopped && !local?.full && drained < MAX_TICK_PACKETS; drained++) {
				pending = read();
				const packet = await pending;
				if (stopped) return;
				pending = undefined;
				const frame = audioPacket(packet);
				if (!frame) {
					if (drained === 0 && !retryReason && performance.now() - lastPacketAt > 10_000)
						onError("speech_preview_read");
					break;
				}
				lastPacketAt = performance.now();
				retain(frame);
			}
		} catch {
			if (stopped) return;
			// Native empty reads and transient bridge errors do not tear down a healthy socket.
			if (!retryReason) onError("speech_preview_read");
		}
		if (stopped) return;
		const id = meetingId();
		if (id) {
			boundMeeting = id;
			local?.bind(id);
		}
		if (!local?.active && !connection && id && performance.now() >= retryAt) connectFromRetained(id);
		if (connection) sendAvailable(connection);
		if (!stopped) timer = setTimeout(tick, POLL_MS);
	}

	void tick();
	return async (finish: boolean, drain = false) => {
		stopped = true;
		clearTimeout(timer);
		try {
			if (!finish) {
				local?.abandon();
				return;
			}
			const id = meetingId() ?? boundMeeting;
			if (drain) {
				const inFlight = pending && audioPacket(await pending);
				if (inFlight) retain(inFlight);
				for (let count = 0; count < MAX_TICK_PACKETS; count++) {
					const frame = audioPacket(await read());
					if (!frame) break;
					retain(frame);
				}
			}
			if (local?.active) {
				if (id) local.bind(id);
				if (await local.finish(drain ? retained : [])) return;
			}
			const stopBy = performance.now() + STOP_DRAIN_MS;
			if (
				!connection &&
				drain &&
				id &&
				!retryReason?.endsWith("_quota_exhausted") &&
				retryReason !== "speech_rate_limited"
			)
				connectFromRetained(id);
			while (connection) {
				const peer = connection;
				if (sendAvailable(peer)) {
					await peer.stream.finish();
					if (connection === peer) connection = undefined;
					break;
				}
				if (performance.now() >= stopBy) break;
				await new Promise<void>((resolve) => setTimeout(resolve, POLL_MS));
			}
		} catch {
			// The original recording can still be finalized if the preview reader failed.
		} finally {
			local?.abandon();
			connection?.stream.stop();
			connection = undefined;
			retained.length = 0;
			await release().catch(() => {});
		}
	};
}

export function mergeMeetingPreview(
	durable: string,
	sentences: readonly VoiceSentence[],
	recentCaptionIds?: readonly string[],
): string {
	const formatTime = (ms: number) => new Date(ms).toISOString().slice(11, 23);
	const plain = (text: string) =>
		text
			.replace(/^说话人 [1-8]：/u, "")
			.replace(/\s+/gu, "")
			.normalize("NFC");
	// The cache already filtered identified echoes. Identical lines can belong to different tracks.
	const lines = durable.split("\n").filter(Boolean);
	const rows = (recentCaptionIds?.length ? lines : [...new Set(lines)]).map((line) => ({
		line,
		timed: parseMeetingTranscript(line)[0],
	}));
	const persisted = new Map<number, NonNullable<(typeof rows)[number]["timed"]>[]>();
	for (const { timed } of rows) {
		if (timed?.startMs == null || timed.endMs == null) continue;
		const at = persisted.get(timed.startMs) ?? [];
		at.push(timed);
		persisted.set(timed.startMs, at);
	}
	const additions: typeof rows = [];
	const seen = new Set(rows.map((row) => row.line));
	const covered = (startMs: number, endMs: number, text: string) => {
		const wanted = plain(text);
		let matched = "";
		let at = startMs;
		for (let i = 0; i < 256; i++) {
			const candidates = persisted.get(at);
			// Don't pick between simultaneous tracks or consume unknown source annotations.
			if (candidates?.length !== 1)
				return !!candidates?.some((r) => at === startMs && r.endMs === endMs && plain(r.text) === wanted);
			const row = candidates[0];
			if (!row || row.endMs == null || row.endMs > endMs) return false;
			matched += plain(row.text);
			if (!wanted.startsWith(matched)) return false;
			if (row.endMs === endMs) return wanted === matched;
			if (row.endMs <= at) return false;
			at = row.endMs;
		}
		return false;
	};
	for (const sentence of sentences) {
		const text = sentence.text.trim();
		if (!text) continue;
		const { startMs, endMs } = sentence;
		const valid =
			startMs !== undefined &&
			endMs !== undefined &&
			startMs >= 0 &&
			endMs >= startMs &&
			endMs <= MEETING_MAX_DURATION_MS;
		if (valid && covered(startMs, endMs, text)) continue;
		const line = valid ? `${formatTime(startMs)}–${formatTime(endMs)} 归属待确认：${text}` : text;
		if (seen.has(line)) continue;
		seen.add(line);
		additions.push({ line, timed: parseMeetingTranscript(line)[0] });
	}
	if (!additions.length) return rows.map((row) => row.line).join("\n");
	const combined = [...rows, ...additions];
	// Merge only timed slots; leave notes and any legacy untimed content in their original slots.
	const timed = combined
		.filter((row) => row.timed?.startMs != null)
		.sort((a, b) => (a.timed?.startMs ?? 0) - (b.timed?.startMs ?? 0));
	let next = 0;
	return combined.map((row) => (row.timed?.startMs == null ? row.line : (timed[next++]?.line ?? row.line))).join("\n");
}
