import { expect, test, vi } from "vitest";
import { mergeMeetingPreview, readMeetingPreview } from "./meeting-preview.ts";
import type { VoiceStreamPosition } from "./voice-transcript.ts";

type Position = (kind: "ready" | "ack", data: VoiceStreamPosition) => void;
const { openTransport, peers } = vi.hoisted(() => {
	const peers: {
		frame: ReturnType<typeof vi.fn>;
		stop: ReturnType<typeof vi.fn>;
		finish: ReturnType<typeof vi.fn>;
		position: Position;
		disconnected: () => void;
	}[] = [];
	const openTransport = vi.fn((_open: unknown, _onText: unknown, options: { onPosition: Position }) => {
		let disconnected = () => {};
		const result = new Promise<void>((resolve) => {
			disconnected = resolve;
		});
		const peer = {
			frame: vi.fn(),
			stop: vi.fn(),
			finish: vi.fn().mockResolvedValue(undefined),
			position: options.onPosition,
			disconnected,
		};
		peers.push(peer);
		return { ...peer, result };
	});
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
		expect(read).toHaveBeenCalledOnce();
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

test("reconnect skips the durable boundary while replaying forwarded PCM from an uncommitted sentence", async () => {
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
			expect.objectContaining({ startMs: 100 }),
		);
		peers[1]?.position("ready", { startMs: 150, durableThroughMs: 150 });
		await vi.advanceTimersByTimeAsync(80);
		expect(peers[1]?.frame.mock.calls).toEqual([[second.slice(4 + 1_600).buffer], [third.slice(4).buffer]]);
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
		await vi.advanceTimersByTimeAsync(80);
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
