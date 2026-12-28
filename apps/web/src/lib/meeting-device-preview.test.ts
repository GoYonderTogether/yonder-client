import { NetworkError } from "@yonder/api-client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type DeviceRecognizer, nativeRecognizer, startDevicePreview } from "./meeting-device-preview.ts";
import { readMeetingPreview } from "./meeting-preview.ts";
import { invokeMeetingRecorder } from "./meeting-recorder.ts";
import { startVoiceTranscript } from "./voice-transcript.ts";

vi.mock("./meeting-recorder.ts", () => ({ invokeMeetingRecorder: vi.fn() }));
vi.mock("./voice-transcript.ts", () => ({ startVoiceTranscript: vi.fn() }));
const invoke = vi.mocked(invokeMeetingRecorder);
const cloud = vi.mocked(startVoiceTranscript);
const finalized = { startMs: 0, endMs: 100, text: "记录开始", finalResult: true };
const next = { ...finalized, startMs: 100, endMs: 200, text: "继续" };
const wav = (startMs: number) => {
	const result = new Uint8Array(3204);
	new DataView(result.buffer).setUint32(0, startMs, true);
	result.fill(startMs + 1, 4);
	return result;
};
function setup() {
	const device = {
		start: vi.fn<DeviceRecognizer["start"]>().mockResolvedValue(true),
		feed: vi.fn<DeviceRecognizer["feed"]>().mockResolvedValue([]),
		stop: vi.fn<DeviceRecognizer["stop"]>().mockResolvedValue([]),
		save: vi
			.fn<DeviceRecognizer["save"]>()
			.mockImplementation(async (_id, caption) => ({ durableThroughMs: caption.endMs })),
	};
	const options = {
		device,
		read: vi.fn().mockResolvedValue(new Uint8Array()),
		release: vi.fn().mockResolvedValue(undefined),
		meetingId: vi.fn<() => string | undefined>().mockReturnValue("meeting"),
		open: vi.fn(),
		onSentence: vi.fn(),
		discardDevice: vi.fn(),
		onError: vi.fn(),
	};
	const socket = {
		frame: vi.fn(),
		stop: vi.fn(),
		finish: vi.fn().mockResolvedValue(""),
		result: new Promise<undefined>(() => {}),
		ready: Promise.resolve(true),
	};
	cloud.mockReturnValue(socket);
	return { device, options, socket };
}
beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.resetAllMocks();
	vi.useRealTimers();
});

test("the device shows a provisional sentence before binding, syncs only finals and drains the tail without a cloud session", async () => {
	const { device, options } = setup();
	options.meetingId.mockReturnValue(undefined);
	options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(100));
	device.feed.mockResolvedValueOnce([{ ...finalized, finalResult: false }]).mockResolvedValueOnce([finalized]);
	device.stop.mockResolvedValueOnce([next]);
	const close = readMeetingPreview(options);
	await vi.advanceTimersByTimeAsync(90);
	expect(options.onSentence).toHaveBeenCalledWith(0, expect.objectContaining({ final: false, sentenceId: 0 }));
	expect(device.save).not.toHaveBeenCalled();
	options.meetingId.mockReturnValue("meeting");
	await vi.advanceTimersByTimeAsync(80);
	await close(true, true);
	expect(device.save.mock.calls.map(([id, r]) => [id, r.text])).toEqual([
		["meeting", finalized.text],
		["meeting", next.text],
	]);
	expect(options.onSentence).toHaveBeenCalledWith(0, expect.objectContaining({ final: true, sentenceId: 1 }));
	expect(device.stop).toHaveBeenCalledWith(true);
	expect(options.release).toHaveBeenCalledOnce();
	expect(cloud).not.toHaveBeenCalled();
});

test("native failure resumes cloud only after the durable cursor, without losing the failed packet", async () => {
	const { device, options, socket } = setup();
	options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(100));
	device.feed.mockResolvedValueOnce([finalized]).mockRejectedValueOnce(new Error("edge_unavailable"));
	const close = readMeetingPreview(options);
	await vi.advanceTimersByTimeAsync(165);
	expect(cloud).toHaveBeenCalledOnce();
	const transport = cloud.mock.calls[0]?.[2];
	expect(transport?.startMs).toBe(100);
	transport?.onPosition?.("ready", { startMs: 100, throughMs: 100, durableThroughMs: 100 });
	await vi.advanceTimersByTimeAsync(80);
	expect(socket.frame).toHaveBeenCalledExactlyOnceWith(wav(100).slice(4).buffer);
	expect(options.discardDevice).toHaveBeenCalledOnce();
	await close(true);
});

test("an uninstalled model falls through to the negotiated service, never to an unadvertised socket", async () => {
	for (const negotiated of [false, true]) {
		const { options, device } = setup();
		device.start.mockResolvedValue(false);
		options.read.mockResolvedValueOnce(wav(0));
		const close = readMeetingPreview({ ...options, cloudAvailable: () => negotiated });
		await vi.advanceTimersByTimeAsync(90);
		expect(cloud).toHaveBeenCalledTimes(Number(negotiated));
		await close(false);
	}
});

test("a temporary network outage keeps previewing and retries identical captions in order", async () => {
	const { device, options } = setup();
	options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(100));
	device.feed.mockResolvedValueOnce([finalized]).mockResolvedValueOnce([next]);
	device.save.mockRejectedValueOnce(new NetworkError("offline"));
	const close = readMeetingPreview(options);
	await vi.advanceTimersByTimeAsync(300);
	expect(options.onSentence).toHaveBeenCalledWith(0, expect.objectContaining({ text: next.text, final: false }));
	expect(device.save).toHaveBeenCalledOnce();
	await vi.advanceTimersByTimeAsync(1000);
	expect(device.save.mock.calls.map(([, item]) => item.startMs)).toEqual([0, 0, 100]);
	expect(cloud).not.toHaveBeenCalled();
	await close(true, true);
});

test("a cancelled reader cannot send delayed inference results or block the audio queue", async () => {
	const { device, options } = setup();
	let resolve!: (rows: (typeof finalized)[]) => void;
	device.feed.mockReturnValue(
		new Promise((done) => {
			resolve = done;
		}),
	);
	options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(100));
	const close = readMeetingPreview(options);
	await vi.advanceTimersByTimeAsync(260);
	expect(options.read.mock.calls.length).toBeGreaterThan(2);
	await close(false);
	resolve([finalized]);
	await vi.advanceTimersByTimeAsync(20);
	expect(device.stop).toHaveBeenCalledWith(false);
	expect(device.save).not.toHaveBeenCalled();
	expect(options.onSentence).not.toHaveBeenCalled();
});

test("desktop repair releases the stream and sends only contiguous, uncovered audio to the batch engine", async () => {
	invoke
		.mockResolvedValueOnce({ streaming: true, batch: true })
		.mockResolvedValueOnce(true)
		.mockResolvedValueOnce([finalized])
		.mockResolvedValueOnce([])
		.mockResolvedValueOnce("尾段找到");
	const { device } = setup();
	const reader = nativeRecognizer("owner", "reader", device.save);
	const local = startDevicePreview(reader, vi.fn(), vi.fn(), vi.fn());
	const frame = { startMs: 0, pcm: new Uint8Array(32 * 2200).fill(10).buffer };
	local.bind("meeting");
	local.push(frame);
	expect(await local.finish([frame])).toBe(true);
	expect(invoke.mock.calls.map(([k]) => k)).toEqual([
		"edge_status",
		"edge_start",
		"edge_feed",
		"edge_stop",
		"edge_transcribe",
	]);
	expect(invoke.mock.calls[4]?.[1].pcm).toHaveLength(32 * 2100);
	expect(device.save).toHaveBeenLastCalledWith(
		"meeting",
		{ text: "尾段找到", startMs: 100, endMs: 2200 },
		expect.any(AbortSignal),
	);
});

test("batch-only desktop uses bounded PCM slices, never transcribes silence and flushes the final fragment", async () => {
	invoke.mockResolvedValueOnce({ streaming: false, batch: true }).mockResolvedValueOnce("有声");
	const reader = nativeRecognizer("owner", "reader", vi.fn());
	expect(await reader.start()).toBe(true);
	for (let i = 0; i < 10; i++)
		expect(await reader.feed({ startMs: i * 1000, pcm: new ArrayBuffer(32_000) })).toEqual([]);
	expect(invoke).toHaveBeenCalledOnce();
	await reader.feed({ startMs: 10000, pcm: new Uint8Array(32_000).fill(5).buffer });
	expect(await reader.stop(true)).toEqual([{ startMs: 10000, endMs: 11000, text: "有声", finalResult: true }]);
});

test("a stalled caption upload is cancelled and retried in order without shutting down device recognition", async () => {
	const { device, options } = setup();
	options.read.mockResolvedValueOnce(wav(0));
	device.feed.mockResolvedValueOnce([finalized]).mockResolvedValueOnce([next]);
	device.save.mockImplementationOnce(() => new Promise(() => {}));
	const close = readMeetingPreview({ ...options, cloudAvailable: () => false });
	await vi.advanceTimersByTimeAsync(5100);
	expect(device.stop).not.toHaveBeenCalled();
	expect(device.save.mock.calls[0]?.[2].aborted).toBe(true);
	options.read.mockResolvedValueOnce(wav(100));
	await vi.advanceTimersByTimeAsync(200);
	expect(options.onSentence).toHaveBeenCalledWith(0, expect.objectContaining({ text: next.text, final: false }));
	expect(device.save).toHaveBeenCalledOnce();
	await vi.advanceTimersByTimeAsync(1000);
	expect(device.save.mock.calls.map(([, item]) => item.startMs)).toEqual([0, 0, 100]);
	expect(device.save.mock.calls[1]?.[2].aborted).toBe(false);
	expect(options.discardDevice).not.toHaveBeenCalled();
	expect(cloud).not.toHaveBeenCalled();
	await close(true, true);
});
