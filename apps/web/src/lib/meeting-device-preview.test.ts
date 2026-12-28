import { ApiClient, ApiError, createEndpoints, NetworkError } from "@yonder/api-client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { captionSaver, type DeviceRecognizer, nativeRecognizer, startDevicePreview } from "./meeting-device-preview.ts";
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

test("a queued caption survives a deployment outage and a retry while closing", async () => {
	const { device, options } = setup();
	options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(100));
	device.feed.mockResolvedValueOnce([finalized]).mockResolvedValueOnce([next]);
	device.save
		.mockRejectedValueOnce(
			new ApiError({ code: "upstream_unavailable", status: 503, message: "temporarily unavailable" }),
		)
		.mockRejectedValueOnce(new NetworkError("offline"));
	const close = readMeetingPreview({ ...options, cloudAvailable: () => false });
	await vi.advanceTimersByTimeAsync(500);
	expect(options.discardDevice).not.toHaveBeenCalled();
	const finished = close(true, true);
	await vi.advanceTimersByTimeAsync(5000);
	await finished;
	expect(device.save.mock.calls.map(([, caption]) => caption.startMs)).toEqual([0, 0, 0, 100]);
	expect(options.onSentence).toHaveBeenCalledWith(0, expect.objectContaining({ text: next.text, final: true }));
	expect(cloud).not.toHaveBeenCalled();
});

test("a native decoder failure replays unconfirmed audio locally without repeating a queued caption", async () => {
	const { device, options } = setup();
	options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(100)).mockResolvedValueOnce(wav(200));
	device.feed
		.mockResolvedValueOnce([finalized])
		.mockResolvedValueOnce([])
		.mockRejectedValueOnce(new Error("edge_unavailable"))
		.mockResolvedValueOnce([next]);
	device.save.mockRejectedValueOnce(new NetworkError("offline"));
	const close = readMeetingPreview({ ...options, cloudAvailable: () => false });
	await vi.advanceTimersByTimeAsync(2100);
	expect(device.start).toHaveBeenCalledTimes(2);
	expect(device.feed.mock.calls.map(([f]) => f.startMs)).toEqual([0, 100, 200, 100, 200]);
	expect(device.save.mock.calls.map(([, caption]) => caption.startMs)).toEqual([0, 0, 100]);
	await close(true, true);
	expect(cloud).not.toHaveBeenCalled();
});

test("a native PCM discontinuity starts a new local stream without joining audio across the gap", async () => {
	const { device, options } = setup();
	options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(33000));
	device.feed.mockResolvedValueOnce([finalized]).mockResolvedValueOnce([{ ...next, startMs: 33000, endMs: 33100 }]);
	const close = readMeetingPreview({ ...options, cloudAvailable: () => false });
	await vi.advanceTimersByTimeAsync(1200);
	expect(device.start).toHaveBeenCalledTimes(2);
	expect(device.save.mock.calls.map(([, caption]) => caption.startMs)).toEqual([0, 33000]);
	await close(true, true);
	expect(cloud).not.toHaveBeenCalled();
});

test("the full native 30 second backlog can drain during stop even if inference takes three seconds", async () => {
	const { device, options } = setup();
	const queue = Array.from({ length: 60 }, (_, i) => {
		const packet = new Uint8Array(16004);
		new DataView(packet.buffer).setUint32(0, i * 500, true);
		return packet;
	});
	options.read.mockImplementation(async () => queue.shift() ?? new Uint8Array());
	device.feed.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve([]), 3000)));
	device.stop.mockResolvedValueOnce([{ ...finalized, startMs: 29500, endMs: 30000 }]);
	const close = readMeetingPreview({ ...options, cloudAvailable: () => false });
	await vi.advanceTimersByTimeAsync(200);
	const finished = close(true, true);
	await vi.advanceTimersByTimeAsync(3200);
	await finished;
	expect(device.feed).toHaveBeenCalledTimes(60);
	expect(device.save).toHaveBeenCalledOnce();
	expect(cloud).not.toHaveBeenCalled();
});

test.each(["abort", "truncated", "499", "logout", "switch"])(
	"a confirmed caption followed by a disconnected POST (%s) retries only in the original session",
	async (mode) => {
		const { device, options } = setup();
		const posted: string[] = [];
		const client = new ApiClient({
			baseUrl: "https://example.invalid",
			clientKind: "shell",
			appVersion: "1.0",
			tokens: { getAccessToken: () => null, setAccessToken() {} },
			fetch: async (_url, init) => {
				posted.push(String(init?.body));
				if (posted.length === 2) {
					if (mode === "logout") client.clearTokens();
					if (mode === "truncated") return new Response("{");
					if (mode === "499") return new Response(null, { status: 499 });
					throw new DOMException("Connection lost", "AbortError");
				}
				return Response.json({ durableThroughMs: JSON.parse(String(init?.body)).endMs });
			},
		});
		const api = createEndpoints(client);
		device.save.mockImplementation(captionSaver(client, api, "recording", () => true));
		options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(100));
		device.feed.mockResolvedValueOnce([finalized]).mockResolvedValueOnce([next]);
		const close = readMeetingPreview({ ...options, cloudAvailable: () => false });
		await vi.advanceTimersByTimeAsync(500);
		if (mode === "switch") await client.setSession({ accessToken: "replacement" });
		await vi.advanceTimersByTimeAsync(1600);
		const changed = mode === "logout" || mode === "switch";
		expect(posted).toHaveLength(changed ? 2 : 3);
		if (!changed) {
			expect(posted[2]).toBe(posted[1]);
			expect(options.discardDevice).not.toHaveBeenCalled();
		}
		await close(false);
		expect(cloud).not.toHaveBeenCalled();
	},
);

test.each(["renew", "switch", "logout", "denied"])(
	"a segment 401 shares a slow refresh with a disconnected caption: %s",
	async (mode) => {
		const { device, options } = setup();
		let token: string | null = "first";
		let refreshes = 0;
		let signedIn = true;
		const accepted: string[] = [];
		const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
		let calls = 0;
		const client = new ApiClient({
			baseUrl: "https://example.invalid",
			clientKind: "shell",
			appVersion: "1.0",
			onSessionLost: () => {
				signedIn = false;
			},
			tokens: {
				getAccessToken: () => token,
				setAccessToken(t) {
					token = t;
				},
				getRefreshToken: () => "fixture",
			},
			fetch: async (url, init) => {
				init?.signal?.throwIfAborted();
				if (url.endsWith("/auth/refresh")) {
					refreshes++;
					await wait(25000);
					return mode === "denied" ? new Response(null, { status: 401 }) : Response.json({ accessToken: "renewed" });
				}
				if (url.endsWith("/segments/645")) {
					if (token === "first") {
						await wait(5893);
						return new Response(null, { status: 401 });
					}
					return Response.json({});
				}
				calls++;
				if (calls === 2) throw new DOMException("disconnected", "AbortError");
				if (calls > 2 && token === "first") return new Response(null, { status: 401 });
				accepted.push(String(token));
				return Response.json({ durableThroughMs: JSON.parse(String(init?.body)).endMs });
			},
		});
		device.save.mockImplementation(captionSaver(client, createEndpoints(client), "recording", () => signedIn));
		device.feed.mockResolvedValueOnce([finalized]).mockResolvedValueOnce([next]);
		options.read.mockResolvedValueOnce(wav(0));
		const close = readMeetingPreview({ ...options, cloudAvailable: () => false });
		await vi.advanceTimersByTimeAsync(17000);
		const segment = client.request("/v1/meetings/m/live/segments/645", { body: {} }).catch(() => null);
		options.read.mockResolvedValueOnce(wav(100));
		await vi.advanceTimersByTimeAsync(7000);
		if (mode === "switch") await client.setSession({ accessToken: "other" });
		if (mode === "logout") await client.clearTokens();
		await vi.advanceTimersByTimeAsync(40000);
		await segment;
		expect(refreshes).toBe(1);
		expect(accepted).toEqual(mode === "renew" ? ["first", "renewed"] : ["first"]);
		if (mode === "switch") expect(token).toBe("other");
		if (mode === "logout") expect(token).toBeNull();
		await close(false);
		expect(cloud).not.toHaveBeenCalled();
	},
);

test("the native reader recovers a stale worker under a new ID, preserving the confirmed prefix", async () => {
	const { device, options } = setup();
	const issued: string[] = [];
	let feeds = 0;
	invoke.mockImplementation(async (command, args) => {
		if (command === "edge_status") return { streaming: true, batch: false };
		if (command === "edge_start") {
			issued.push(String(args.readerId));
			return true;
		}
		if (command === "edge_feed") {
			feeds++;
			if (feeds === 1) return [finalized];
			if (feeds === 2) throw "edge_unavailable";
			return [next];
		}
		return [];
	});
	options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(100));
	const close = readMeetingPreview({
		...options,
		device: nativeRecognizer("owner", "original", device.save),
		cloudAvailable: () => true,
	});
	await vi.advanceTimersByTimeAsync(1200);
	expect(issued).toHaveLength(2);
	expect(issued[1]).not.toBe(issued[0]);
	expect(device.save.mock.calls.map(([, item]) => item.startMs)).toEqual([0, 100]);
	expect(cloud).not.toHaveBeenCalled();
	await close(true, true);
});

test("a failed native stop still flushes previously confirmed text and attempts the local tail", async () => {
	const { device, options } = setup();
	options.read.mockResolvedValueOnce(wav(0)).mockResolvedValueOnce(wav(100));
	device.feed.mockResolvedValueOnce([finalized]);
	device.save.mockRejectedValueOnce(new NetworkError("offline"));
	device.stop.mockRejectedValueOnce(new Error("edge_unavailable"));
	const recoverTail = vi.fn().mockResolvedValueOnce([next]);
	const close = readMeetingPreview({ ...options, device: { ...device, recoverTail }, cloudAvailable: () => false });
	await vi.advanceTimersByTimeAsync(100);
	await close(true, true);
	expect(recoverTail).toHaveBeenCalledWith(expect.any(Array), 100);
	expect(device.save.mock.calls.map(([, item]) => item.startMs)).toEqual([0, 0, 100]);
	expect(cloud).not.toHaveBeenCalled();
});

test.each(["sealed", "forbidden", "paused", "revoked", "catchup"])(
	"caption conflicts do not bypass a closed or unauthorized stream: %s",
	async (mode) => {
		const { device, options } = setup();
		let posts = 0;
		let polls = 0;
		const client = new ApiClient({
			baseUrl: "https://example.invalid",
			clientKind: "shell",
			appVersion: "1.0",
			tokens: { getAccessToken: () => null, setAccessToken() {} },
			fetch: async (url) => {
				if (url.endsWith("/live")) {
					polls++;
					if (mode === "revoked" && polls === 3) return new Response(null, { status: 403 });
					return Response.json({
						meetingId: "meeting",
						recording: mode !== "sealed",
						captureState: mode === "paused" ? "paused" : "recording",
						previewEnabled: true,
						nextSegmentIndex: mode === "catchup" && polls > 1 ? 646 : 645,
					});
				}
				posts++;
				if (mode === "forbidden") return new Response(null, { status: 403 });
				if (mode === "catchup" && posts === 2) return Response.json({ durableThroughMs: 100 });
				return Response.json({ error: { code: "conflict_version" } }, { status: 409 });
			},
		});
		device.save.mockImplementation(captionSaver(client, createEndpoints(client), "recording", () => true));
		device.feed.mockResolvedValueOnce([finalized]);
		options.read.mockResolvedValueOnce(wav(0));
		const close = readMeetingPreview({ ...options, cloudAvailable: () => true });
		await vi.advanceTimersByTimeAsync(90000);
		if (mode === "revoked") expect(polls).toBe(3);
		expect(posts).toBe(mode === "catchup" ? 2 : 1);
		if (mode === "catchup")
			expect(options.onSentence).toHaveBeenCalledWith(0, expect.objectContaining({ final: true }));
		else expect(options.discardDevice).toHaveBeenCalledOnce();
		await close(true, true);
		expect(cloud).not.toHaveBeenCalled();
	},
);

test("segment 645 survives 401, 408 at +68s and 200 at +163s while captions wait on the same live recording", async () => {
	const { device, options } = setup();
	const responses: number[] = [];
	const posts: number[] = [];
	let cursor = 645;
	let polls = 0;
	const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
	const client = new ApiClient({
		baseUrl: "https://example.invalid",
		clientKind: "shell",
		appVersion: "1.0",
		tokens: { getAccessToken: () => "fixture", setAccessToken() {}, getRefreshToken: () => "fixture" },
		fetch: async (url, init) => {
			if (url.endsWith("/auth/refresh")) return Response.json({ accessToken: "renewed" });
			if (url.endsWith("/segments/645")) {
				const status = [401, 408, 200][responses.length] ?? 500;
				if (status === 408) await wait(68000);
				if (status === 200) {
					await wait(95000);
					cursor++;
				}
				responses.push(status);
				return Response.json({}, { status });
			}
			if (url.endsWith("/live")) {
				polls++;
				return Response.json({
					meetingId: "meeting",
					recording: true,
					previewEnabled: true,
					captureState: "recording",
					nextSegmentIndex: cursor,
				});
			}
			const body = JSON.parse(String(init?.body));
			posts.push(body.startMs);
			if (posts.length === 1) throw new DOMException("disconnected", "AbortError");
			if (cursor === 645) return Response.json({ error: { code: "conflict_version" } }, { status: 409 });
			return Response.json({ durableThroughMs: body.endMs });
		},
	});
	const api = createEndpoints(client);
	device.save.mockImplementation(captionSaver(client, api, "recording", () => true));
	device.feed.mockResolvedValueOnce([finalized]).mockResolvedValueOnce([next]);
	options.read.mockResolvedValueOnce(wav(0));
	const close = readMeetingPreview({ ...options, cloudAvailable: () => false });
	const upload = () => api.uploadLiveMeetingSegment("meeting", 645, new Blob([wav(0)]), new AbortController().signal);
	const completed = upload().catch(upload);
	await vi.advanceTimersByTimeAsync(68000);
	expect(responses).toEqual([401, 408]);
	options.read.mockResolvedValueOnce(wav(100));
	await vi.advanceTimersByTimeAsync(94999);
	expect(device.stop).not.toHaveBeenCalled();
	expect(posts).toEqual([0, 0]);
	expect(polls).toBeLessThan(20);
	await vi.advanceTimersByTimeAsync(1);
	await completed;
	expect(responses).toEqual([401, 408, 200]);
	await vi.advanceTimersByTimeAsync(15100);
	expect(posts).toEqual([0, 0, 0, 100]);
	expect(options.onSentence).toHaveBeenCalledWith(0, expect.objectContaining({ text: next.text, final: true }));
	expect(cloud).not.toHaveBeenCalled();
	await close(true, true);
});

test.each([true, false])(
	"a live recording requesting speakers chooses one negotiated recognizer (stream available %s)",
	async (available) => {
		const { device, options, socket } = setup();
		options.meetingId.mockReturnValue(undefined);
		options.read.mockResolvedValueOnce(wav(0));
		const close = readMeetingPreview({ ...options, preferCloud: true, cloudAvailable: () => available });
		await vi.advanceTimersByTimeAsync(160);
		expect(device.start).not.toHaveBeenCalled();
		options.meetingId.mockReturnValue("meeting");
		await vi.advanceTimersByTimeAsync(180);
		expect(device.start).toHaveBeenCalledTimes(Number(!available));
		expect(cloud).toHaveBeenCalledTimes(Number(available));
		if (available) {
			cloud.mock.calls[0]?.[2]?.onPosition?.("ready", { startMs: 0 });
			await vi.advanceTimersByTimeAsync(80);
			expect(socket.frame).toHaveBeenCalledExactlyOnceWith(wav(0).slice(4).buffer);
			expect(device.feed).not.toHaveBeenCalled();
		} else expect(device.feed).toHaveBeenCalledOnce();
		await close(false);
	},
);
