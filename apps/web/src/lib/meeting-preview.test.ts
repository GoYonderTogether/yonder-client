import { expect, test, vi } from "vitest";
import { mergeMeetingPreview, readMeetingPreview } from "./meeting-preview.ts";
import type { VoiceSentence, VoiceStreamPosition } from "./voice-transcript.ts";

type Position = (kind: "ready" | "ack", data: VoiceStreamPosition) => void;
const { openTransport, peers } = vi.hoisted(() => {
	const peers: {
		frame: ReturnType<typeof vi.fn>;
		stop: ReturnType<typeof vi.fn>;
		finish: ReturnType<typeof vi.fn>;
		position: Position;
		sentence: (value: VoiceSentence) => void;
		error: (reason: string) => void;
		disconnected: () => void;
	}[] = [];
	const openTransport = vi.fn(
		(
			_open: unknown,
			_onText: unknown,
			options: { onPosition: Position; onSentence: (value: VoiceSentence) => void; onError: (reason: string) => void },
		) => {
			let disconnected = () => {};
			const result = new Promise<void>((resolve) => {
				disconnected = resolve;
			});
			const peer = {
				frame: vi.fn(),
				stop: vi.fn(),
				finish: vi.fn().mockResolvedValue(undefined),
				position: options.onPosition,
				sentence: options.onSentence,
				error: options.onError,
				disconnected,
			};
			peers.push(peer);
			return { ...peer, result };
		},
	);
	return { openTransport, peers };
});
vi.mock("./voice-transcript.ts", () => ({ startVoiceTranscript: openTransport }));

function packet(startMs: number, value: number) {
	const bytes = new Uint8Array(3_204);
	new DataView(bytes.buffer).setUint32(0, startMs, true);
	bytes.fill(value, 4);
	return bytes;
}

test("buffers the first local packet before a bound meeting and flushes the native tail before finish", async () => {
	vi.useFakeTimers();
	openTransport.mockClear();
	peers.length = 0;
	const first = packet(29, 1);
	const tail = packet(129, 2);
	const read = vi.fn().mockResolvedValue(new Uint8Array()).mockResolvedValueOnce(first);
	const release = vi.fn().mockResolvedValue(undefined);
	let id: string | undefined;
	const close = readMeetingPreview({
		read,
		release,
		meetingId: () => id,
		open: vi.fn(),
		onSentence: vi.fn(),
		onError: vi.fn(),
	});
	try {
		await vi.advanceTimersByTimeAsync(0);
		expect(read).toHaveBeenCalled();
		expect(openTransport).not.toHaveBeenCalled();
		id = "bound-meeting";
		await vi.advanceTimersByTimeAsync(80);
		expect(openTransport).toHaveBeenCalledWith(
			expect.any(Function),
			expect.any(Function),
			expect.objectContaining({ startMs: 29 }),
		);
		const peer = peers[0];
		if (!peer) throw new Error("missing test connection");
		expect(peer.frame).not.toHaveBeenCalled();
		peer.position("ready", { startMs: 29 });
		await vi.advanceTimersByTimeAsync(80);
		expect(peer.frame).toHaveBeenCalledWith(first.slice(4).buffer);
		read.mockResolvedValueOnce(tail);
		await close(true, true);
		expect(peer.frame).toHaveBeenLastCalledWith(tail.slice(4).buffer);
		expect(peer.frame).toHaveBeenCalledBefore(peer.finish);
		expect(peer.finish).toHaveBeenCalledOnce();
		expect(peer.stop).not.toHaveBeenCalled();
		expect(release).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
});

test("reconnect skips acknowledged PCM even if the final sentence was not saved", async () => {
	vi.useFakeTimers();
	openTransport.mockClear();
	peers.length = 0;
	const first = packet(0, 1);
	const second = packet(100, 2);
	const third = packet(200, 3);
	const read = vi
		.fn()
		.mockResolvedValue(new Uint8Array())
		.mockResolvedValueOnce(first)
		.mockResolvedValueOnce(second)
		.mockResolvedValueOnce(third);
	const close = readMeetingPreview({
		read,
		release: vi.fn().mockResolvedValue(undefined),
		meetingId: () => "meeting",
		open: vi.fn(),
		onSentence: vi.fn(),
		onError: vi.fn(),
	});
	try {
		await vi.advanceTimersByTimeAsync(0);
		peers[0]?.position("ready", { startMs: 0, durableThroughMs: 0 });
		await vi.advanceTimersByTimeAsync(80);
		peers[0]?.position("ack", { throughMs: 200, durableThroughMs: 100 });
		peers[0]?.disconnected();
		await vi.advanceTimersByTimeAsync(1_040);
		expect(openTransport).toHaveBeenNthCalledWith(
			2,
			expect.any(Function),
			expect.any(Function),
			expect.objectContaining({ startMs: 200 }),
		);
		peers[1]?.position("ready", { startMs: 150, durableThroughMs: 150 });
		await vi.advanceTimersByTimeAsync(80);
		expect(peers[1]?.frame.mock.calls).toEqual([[third.slice(4).buffer]]);
		await close(false);
	} finally {
		vi.useRealTimers();
	}
});

test("stopping during the handshake preserves queued audio and waits for the final response", async () => {
	vi.useFakeTimers();
	openTransport.mockClear();
	peers.length = 0;
	const first = packet(0, 1);
	const release = vi.fn().mockResolvedValue(undefined);
	const close = readMeetingPreview({
		read: vi.fn().mockResolvedValue(new Uint8Array()).mockResolvedValueOnce(first),
		release,
		meetingId: () => "meeting",
		open: vi.fn(),
		onSentence: vi.fn(),
		onError: vi.fn(),
	});
	try {
		await vi.advanceTimersByTimeAsync(0);
		const peer = peers[0];
		if (!peer) throw new Error("missing test connection");
		let final: () => void = () => {};
		peer.finish.mockReturnValue(
			new Promise<void>((resolve) => {
				final = resolve;
			}),
		);
		const closing = close(true, true);
		await vi.advanceTimersByTimeAsync(6_080);
		expect(peer.finish).not.toHaveBeenCalled();
		peer.position("ready", { startMs: 0 });
		await vi.advanceTimersByTimeAsync(80);
		expect(peer.frame).toHaveBeenCalledWith(first.slice(4).buffer);
		expect(peer.frame).toHaveBeenCalledBefore(peer.finish);
		expect(release).not.toHaveBeenCalled();
		final();
		await closing;
		expect(release).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
});

test("corrected spans replace their original preview without deleting repeated words later", () => {
	const durable = [
		"00:00:00.000–00:00:02.000 第1段说话人1：为什么会",
		"00:00:02.000–00:00:03.000 归属待确认：这样？",
		"00:00:10.000–00:00:11.000 第1段说话人2：后来。",
	].join("\n");
	expect(
		mergeMeetingPreview(durable, [
			{ sentenceId: 1, final: true, startMs: 0, endMs: 3000, text: "为什么会这样？" },
			{ sentenceId: 2, final: true, startMs: 5000, endMs: 5500, text: "为什么会这样？" },
		]).split("\n"),
	).toEqual([
		...durable.split("\n").slice(0, 2),
		"00:00:05.000–00:00:05.500 归属待确认：为什么会这样？",
		durable.split("\n")[2],
	]);
});

test("intermittent native reads cannot defer the first connection until stop; new speech clears the gap notice", async () => {
	vi.useFakeTimers();
	peers.length = 0;
	let sample = 0;
	const onError = vi.fn();
	const onSentence = vi.fn();
	const close = readMeetingPreview({
		read: async () => {
			sample++;
			if (sample % 2 === 1) throw new Error("read_failed");
			return packet(sample === 2 ? 160 : sample === 4 ? 320 : 420 + (sample - 6) * 50, 1);
		},
		release: vi.fn().mockResolvedValue(undefined),
		meetingId: () => "bound",
		open: vi.fn(),
		onError,
		onSentence,
	});
	try {
		await vi.advanceTimersByTimeAsync(1200);
		expect(peers.length).toBeGreaterThan(0);
		expect(onError).toHaveBeenCalledWith("speech_preview_gap");
		await vi.advanceTimersByTimeAsync(160);
		expect(peers).toHaveLength(2);
		peers[1]?.sentence({ sentenceId: 1, text: "现在能听见了。", final: true });
		expect(onSentence).toHaveBeenCalledOnce();
		expect(onError).toHaveBeenLastCalledWith(null);
	} finally {
		await close(false);
		vi.useRealTimers();
	}
});

test("a quota rejection is not replaced with a generic connection error or retried on every tick", async () => {
	vi.useFakeTimers();
	peers.length = 0;
	const onError = vi.fn();
	const close = readMeetingPreview({
		read: vi.fn().mockResolvedValue(new Uint8Array()).mockResolvedValueOnce(packet(0, 1)),
		release: vi.fn().mockResolvedValue(undefined),
		meetingId: () => "bound",
		open: vi.fn(),
		onError,
		onSentence: vi.fn(),
	});
	try {
		await vi.advanceTimersByTimeAsync(0);
		peers[0]?.error("background_quota_exhausted");
		peers[0]?.disconnected();
		await vi.advanceTimersByTimeAsync(12000);
		expect(onError).toHaveBeenLastCalledWith("background_quota_exhausted");
		expect(peers).toHaveLength(1);
	} finally {
		await close(false);
		vi.useRealTimers();
	}
});

test("throttled 1s ticks drain multiple 500ms packets continuously without abandoning local or cloud ASR", async () => {
	vi.useFakeTimers();
	openTransport.mockClear();
	peers.length = 0;
	const chunk = (startMs: number) => {
		const bytes = new Uint8Array(16_004);
		new DataView(bytes.buffer).setUint32(0, startMs, true);
		bytes.fill(1, 4);
		return bytes;
	};
	const queue: Uint8Array[] = [];
	const read = vi.fn().mockImplementation(async () => queue.shift() ?? new Uint8Array());
	const onError = vi.fn();
	const device = {
		start: vi.fn().mockResolvedValue(true),
		feed: vi.fn().mockResolvedValue([]),
		stop: vi.fn().mockResolvedValue([]),
		save: vi.fn().mockResolvedValue({ durableThroughMs: 0 }),
	};
	const close = readMeetingPreview({
		read,
		device,
		release: vi.fn().mockResolvedValue(undefined),
		meetingId: () => "meeting",
		open: vi.fn(),
		onSentence: vi.fn(),
		onError,
	});
	try {
		// Simulate 15 seconds where timers wake only once per second and native buffered 2x500ms each second.
		for (let sec = 0; sec < 15; sec++) {
			queue.push(chunk(sec * 1_000), chunk(sec * 1_000 + 500));
			await vi.advanceTimersByTimeAsync(sec === 0 ? 0 : 1_000);
		}
		expect(onError).not.toHaveBeenCalledWith("speech_preview_gap");
		expect(device.stop).not.toHaveBeenCalled();
		expect(device.feed).toHaveBeenCalledTimes(30);
	} finally {
		await close(false);
		vi.useRealTimers();
	}
});

test("handshake headroom keeps retained frames intact while waiting for ready on reconnect", async () => {
	vi.useFakeTimers();
	openTransport.mockClear();
	peers.length = 0;
	const makePacket = (startMs: number) => {
		const bytes = new Uint8Array(16_004); // 500ms
		new DataView(bytes.buffer).setUint32(0, startMs, true);
		bytes.fill(2, 4);
		return bytes;
	};
	const queue: Uint8Array[] = [];
	for (let i = 0; i < 60; i++) queue.push(makePacket(i * 500));
	const onError = vi.fn();
	const close = readMeetingPreview({
		read: vi.fn().mockImplementation(async () => queue.shift() ?? new Uint8Array()),
		release: vi.fn().mockResolvedValue(undefined),
		meetingId: () => "meeting",
		open: vi.fn(),
		onSentence: vi.fn(),
		onError,
	});
	try {
		await vi.advanceTimersByTimeAsync(0);
		expect(peers).toHaveLength(1);
		// Retain 30s (60x500ms) plus 3 more 500ms packets arriving during a slow 1.5s handshake before ready.
		for (let i = 60; i < 63; i++) {
			queue.push(makePacket(i * 500));
			await vi.advanceTimersByTimeAsync(500);
		}
		peers[0]?.position("ready", { startMs: 0, durableThroughMs: 0 });
		queue.push(makePacket(31_500)); // A fresh packet arrives before the first send.
		await vi.advanceTimersByTimeAsync(80);
		// Frame 0 must still be present so sendAvailable does not disconnect immediately.
		expect(peers[0]?.frame).toHaveBeenCalled();
		expect(peers[0]?.stop).not.toHaveBeenCalled();
		expect(onError).not.toHaveBeenCalledWith("speech_stream_unavailable");
	} finally {
		await close(false);
		vi.useRealTimers();
	}
});

test("repeated disconnects back off until durable progress, even when the socket becomes ready", async () => {
	vi.useFakeTimers();
	peers.length = 0;
	const close = readMeetingPreview({
		read: vi.fn().mockResolvedValue(new Uint8Array()).mockResolvedValueOnce(packet(0, 1)),
		release: vi.fn().mockResolvedValue(undefined),
		meetingId: () => "bound",
		open: vi.fn(),
		onError: vi.fn(),
		onSentence: vi.fn(),
	});
	try {
		await vi.advanceTimersByTimeAsync(0);
		peers[0]?.disconnected();
		await vi.advanceTimersByTimeAsync(1_040);
		expect(peers).toHaveLength(2);
		peers[1]?.position("ready", { startMs: 0, durableThroughMs: 0 });
		peers[1]?.disconnected();
		await vi.advanceTimersByTimeAsync(1_920);
		expect(peers).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(80);
		expect(peers).toHaveLength(3);
		peers[2]?.position("ready", { startMs: 0 });
		await vi.advanceTimersByTimeAsync(80);
		peers[2]?.position("ack", { throughMs: 100, durableThroughMs: 50 });
		peers[2]?.disconnected();
		await vi.advanceTimersByTimeAsync(1_040);
		expect(peers).toHaveLength(3); // no new audio, no reason to open a fourth stream
	} finally {
		await close(false);
		vi.useRealTimers();
	}
});

test.each([25, 26])("a %i ms gap is accepted only within the clock tolerance", async (gap) => {
	vi.useFakeTimers();
	peers.length = 0;
	const onError = vi.fn();
	const close = readMeetingPreview({
		read: vi
			.fn()
			.mockResolvedValue(new Uint8Array())
			.mockResolvedValueOnce(packet(0, 1))
			.mockResolvedValueOnce(packet(100 + gap, 2)),
		release: vi.fn().mockResolvedValue(undefined),
		meetingId: () => "bound",
		open: vi.fn(),
		onError,
		onSentence: vi.fn(),
	});
	try {
		await vi.advanceTimersByTimeAsync(0);
		if (gap > 25) expect(onError).toHaveBeenCalledWith("speech_preview_gap");
		else {
			peers[0]?.position("ready", { startMs: 0 });
			await vi.advanceTimersByTimeAsync(80);
			expect(peers[0]?.frame).toHaveBeenCalledTimes(2);
			expect(onError).not.toHaveBeenCalled();
		}
	} finally {
		await close(false);
		vi.useRealTimers();
	}
});

test("timed previews keep their timestamps and deduplicate through the six-hour recording limit", () => {
	for (const endMs of [7200123, 21600000]) {
		const sentence = { sentenceId: 1, final: true, startMs: endMs - 100, endMs, text: "末段" };
		const merged = mergeMeetingPreview("", [sentence]);
		expect(merged).toContain(new Date(endMs).toISOString().slice(11, 23));
		expect(mergeMeetingPreview(merged, [sentence])).toBe(merged);
	}
	expect(
		mergeMeetingPreview("", [{ sentenceId: 2, final: true, startMs: 21600000, endMs: 21600001, text: "超限" }]),
	).toBe("超限");
});

test("repeated native packets and a resumed overlap never retransmit the same samples", async () => {
	vi.useFakeTimers();
	peers.length = 0;
	const first = packet(0, 1);
	const overlap = packet(50, 2);
	const read = vi
		.fn()
		.mockResolvedValue(new Uint8Array())
		.mockResolvedValueOnce(first)
		.mockResolvedValueOnce(first)
		.mockResolvedValueOnce(overlap);
	const close = readMeetingPreview({
		read,
		release: vi.fn().mockResolvedValue(undefined),
		meetingId: () => "bound",
		open: vi.fn(),
		onError: vi.fn(),
		onSentence: vi.fn(),
	});
	try {
		await vi.advanceTimersByTimeAsync(0);
		peers[0]?.position("ready", { startMs: 0 });
		await vi.advanceTimersByTimeAsync(80);
		expect(peers[0]?.frame.mock.calls).toEqual([[first.slice(4).buffer], [overlap.slice(4 + 1600).buffer]]);
	} finally {
		await close(false);
		vi.useRealTimers();
	}
});
