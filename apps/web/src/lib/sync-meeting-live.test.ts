import type { LiveMeetingProgress, MeetingRecord } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import {
	MEETING_RESUME_WINDOW_MS,
	type MeetingRecorderState,
	type MeetingRecording,
} from "../features/meetings/index.ts";
import { IncompleteMeetingSeal, shouldSyncMeeting, syncMeetingLive } from "./sync-meeting-live.ts";

function setup(patch: Partial<MeetingRecording> = {}) {
	const time = Date.now();
	const recording: MeetingRecording = {
		id: "local-recorder",
		ownerId: "owner",
		conversationId: "conversation",
		transportMode: "live",
		title: "Meeting",
		state: "recording",
		startedAt: time - 10_000,
		endedAt: null,
		durationMs: 8000,
		savedDurationMs: 8000,
		sampleRate: 16000,
		channels: 1,
		segments: [0, 1].map((index) => ({ index, durationMs: 4000, byteLength: 30 })),
		error: null,
		...patch,
	};
	const status = (nextSegmentIndex: number): LiveMeetingProgress => ({
		meetingId: "cloud-meeting",
		nextSegmentIndex,
		committedThroughSegmentIndex: -1,
		transcript: "",
		recording: true,
		captureState: "recording",
		lastClientSeenAt: time,
		errorCode: null,
	});
	const api = {
		startLiveMeeting: vi.fn().mockResolvedValue(status(1)),
		liveMeeting: vi.fn().mockResolvedValue(status(1)),
		checkpointLiveMeeting: vi.fn(async (_id, captureState) => ({ ...status(1), captureState })),
		uploadLiveMeetingSegment: vi.fn().mockResolvedValue(status(2)),
		finalizeLiveMeeting: vi.fn().mockResolvedValue({} as MeetingRecord),
	};
	const controller = new AbortController();
	const readAudio = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));
	const drainPhotos = vi.fn().mockResolvedValue(2);
	return {
		api,
		recording,
		status,
		controller,
		signal: controller.signal,
		readAudio,
		drainPhotos,
		onProgress: vi.fn(),
		assertOwner: vi.fn(),
	};
}

test("resuming a persisted recording joins its idempotent cloud task and sends only missing durable segments", async () => {
	const f = setup();
	expect(await syncMeetingLive(f)).toBe(false);
	expect(f.api.startLiveMeeting).toHaveBeenCalledWith(
		expect.objectContaining({
			clientRecordingId: f.recording.id,
			supportsStopRequest: true,
			conversationId: f.recording.conversationId,
			transportMode: "live",
		}),
		f.signal,
	);
	expect(f.readAudio.mock.calls).toEqual([[f.recording.id, 1]]);
	expect(f.api.uploadLiveMeetingSegment).toHaveBeenCalledOnce();
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
});

test("live metadata can bind at the first captured samples before a durable WAV exists", async () => {
	const f = setup({ segments: [], durationMs: 80, savedDurationMs: 0 });
	f.api.startLiveMeeting.mockResolvedValueOnce(f.status(0));
	expect(await syncMeetingLive(f)).toBe(false);
	expect(f.api.startLiveMeeting).toHaveBeenCalledOnce();
	expect(f.readAudio).not.toHaveBeenCalled();
});

test("normal recording sends no data before stop, then catches up and waits for local photos before sealing", async () => {
	const f = setup({ transportMode: "record" });
	expect(shouldSyncMeeting(f.recording, Date.now())).toBe(false);
	expect(await syncMeetingLive(f)).toBe(false);
	expect(f.api.startLiveMeeting).not.toHaveBeenCalled();
	const endedAt = Date.now();
	expect(await syncMeetingLive({ ...f, recording: { ...f.recording, state: "ended", endedAt } })).toBe(true);
	expect(f.api.startLiveMeeting).toHaveBeenCalledWith(expect.objectContaining({ transportMode: "record" }), f.signal);
	expect(f.drainPhotos).toHaveBeenCalledBefore(f.api.finalizeLiveMeeting);
	expect(f.api.finalizeLiveMeeting).toHaveBeenCalledWith(
		"cloud-meeting",
		{
			state: "ended",
			endedAt,
			segmentCount: 2,
			photoCount: 2,
		},
		f.signal,
	);
});

test("interruption within the continuation window never seals, then catches up from the current server cursor", async () => {
	const f = setup({ state: "interrupted", endedAt: Date.now() - 5000 });
	expect(await syncMeetingLive(f)).toBe(false);
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
	f.api.liveMeeting.mockResolvedValue({
		meetingId: "cloud-meeting",
		nextSegmentIndex: 2,
		committedThroughSegmentIndex: 1,
		transcript: "Held",
		captureState: "interrupted",
		lastClientSeenAt: Date.now(),
		recording: true,
		errorCode: null,
	});
	const endedAt = Date.now() - 700_000;
	expect(await syncMeetingLive({ ...f, meetingId: "cloud-meeting", recording: { ...f.recording, endedAt } })).toBe(
		true,
	);
	expect(f.readAudio).toHaveBeenCalledOnce();
	expect(f.api.finalizeLiveMeeting).toHaveBeenCalledWith(
		"cloud-meeting",
		expect.objectContaining({ state: "interrupted", endedAt }),
		f.signal,
	);
});

test("owner abort after reading durable bytes never sends them", async () => {
	const f = setup();
	f.readAudio.mockImplementationOnce(async () => {
		f.controller.abort();
		return new Uint8Array([1]);
	});
	await expect(syncMeetingLive(f)).rejects.toThrow();
	expect(f.api.uploadLiveMeetingSegment).not.toHaveBeenCalled();
});

test("failure to archive a photo is recoverable and cannot silently finish the task", async () => {
	const f = setup({ state: "ended", endedAt: Date.now() });
	f.drainPhotos.mockRejectedValueOnce(new Error("offline"));
	await expect(syncMeetingLive(f)).rejects.toThrow("offline");
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
});

test("reconnect reports an observed interruption before recording resumes without repeating an unchanged state", async () => {
	const f = setup();
	await syncMeetingLive({ ...f, captureState: "recording", notifyInterruption: true });
	expect(f.api.checkpointLiveMeeting.mock.calls.map(([, state]) => state)).toEqual(["interrupted", "recording"]);
	f.api.checkpointLiveMeeting.mockClear();
	await syncMeetingLive({ ...f, captureState: "recording" });
	expect(f.api.checkpointLiveMeeting).not.toHaveBeenCalled();
});

test("a photo-only recording seals without invoking speech; an empty recording stays local", async () => {
	const endedAt = Date.now();
	const f = setup({ segments: [], state: "ended", endedAt, transportMode: "record" });
	f.api.startLiveMeeting.mockResolvedValueOnce({
		meetingId: "cloud-meeting",
		nextSegmentIndex: 0,
		committedThroughSegmentIndex: -1,
		transcript: "",
		captureState: "recording",
		lastClientSeenAt: endedAt,
		recording: true,
		errorCode: null,
	});
	expect(await syncMeetingLive(f)).toBe(false);
	expect(f.api.startLiveMeeting).not.toHaveBeenCalled();
	expect(await syncMeetingLive({ ...f, localPhotoCount: 2 })).toBe(true);
	expect(f.readAudio).not.toHaveBeenCalled();
	expect(f.api.uploadLiveMeetingSegment).not.toHaveBeenCalled();
	expect(f.api.finalizeLiveMeeting).toHaveBeenCalledWith(
		"cloud-meeting",
		{ endedAt, state: "ended", segmentCount: 0, photoCount: 2 },
		f.signal,
	);
});

test("interrupted photo-only captures remain local until the resume window expires", async () => {
	const time = Date.now();
	const f = setup({ segments: [], state: "interrupted", endedAt: time });
	const params = { ...f, localPhotoCount: 2 };
	expect(shouldSyncMeeting(f.recording, time + MEETING_RESUME_WINDOW_MS - 1, 2)).toBe(false);
	expect(shouldSyncMeeting(f.recording, time + MEETING_RESUME_WINDOW_MS, 2)).toBe(true);
	expect(await syncMeetingLive(params)).toBe(false);
	expect(f.api.startLiveMeeting).not.toHaveBeenCalled();
	expect(f.drainPhotos).not.toHaveBeenCalled();
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();

	const endedAt = time - MEETING_RESUME_WINDOW_MS;
	f.api.startLiveMeeting.mockResolvedValueOnce({
		meetingId: "cloud-meeting",
		nextSegmentIndex: 0,
		committedThroughSegmentIndex: -1,
		transcript: "",
		captureState: "recording",
		lastClientSeenAt: time,
		recording: true,
		errorCode: null,
	});
	expect(await syncMeetingLive({ ...params, recording: { ...f.recording, endedAt } })).toBe(true);
	expect(f.api.finalizeLiveMeeting).toHaveBeenCalledWith(
		"cloud-meeting",
		{ endedAt, state: "interrupted", segmentCount: 0, photoCount: 2 },
		f.signal,
	);
});

test("a lost seal response is accepted only against the current, complete local snapshot", async () => {
	const f = setup({ state: "ended", endedAt: Date.now() });
	f.api.startLiveMeeting.mockResolvedValue({ ...f.status(2), recording: false, captureState: "ended" });
	expect(await syncMeetingLive(f)).toBe(true);
	expect(await syncMeetingLive({ ...f, getDeviceState: () => undefined })).toBe(false);
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
});

test.each(["start", "checkpoint", "upload"])(
	"a short seal at %s cannot acknowledge completed local audio",
	async (at) => {
		const f = setup({ state: "ended", endedAt: Date.now() });
		const closed = { ...f.status(1), recording: false, captureState: "interrupted" as const };
		if (at === "start") f.api.startLiveMeeting.mockResolvedValueOnce(closed);
		if (at === "checkpoint") {
			f.api.startLiveMeeting.mockResolvedValueOnce({ ...f.status(1), previewEnabled: true });
			f.api.checkpointLiveMeeting.mockResolvedValueOnce(closed);
		}
		if (at === "upload") f.api.uploadLiveMeetingSegment.mockResolvedValueOnce(closed);
		await expect(syncMeetingLive({ ...f, previewChoice: () => false })).rejects.toBeInstanceOf(IncompleteMeetingSeal);
		expect(f.api.uploadLiveMeetingSegment).toHaveBeenCalledTimes(at === "upload" ? 1 : 0);
		expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
	},
);

test("a missing local index does not skip audio or seal a partial meeting", async () => {
	const f = setup({ state: "ended", endedAt: Date.now() });
	f.recording.segments[1] = { index: 2, durationMs: 1000, byteLength: 30 };
	await expect(syncMeetingLive(f)).rejects.toThrow("missing_local_recording_segment");
	expect(f.readAudio).not.toHaveBeenCalled();
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
});

test("a legacy native recording seals at six hours without retrying a rejected local tail", async () => {
	const endedAt = Date.now();
	const segments = Array.from({ length: 5514 }, (_, index) => ({ index, durationMs: 4000, byteLength: 192044 }));
	const f = setup({ state: "ended", endedAt, segments });
	f.api.startLiveMeeting.mockResolvedValueOnce(f.status(5400));
	expect(await syncMeetingLive(f)).toBe(true);
	expect(f.readAudio).not.toHaveBeenCalled();
	expect(f.api.finalizeLiveMeeting).toHaveBeenCalledWith(
		"cloud-meeting",
		{ endedAt, state: "ended", segmentCount: 5400, photoCount: 2 },
		f.signal,
	);
	expect(f.recording.segments).toHaveLength(5514);
});

test("turning off preview syncs the preference before the next audio upload and still seals full audio", async () => {
	const endedAt = Date.now();
	const f = setup({ state: "ended", endedAt });
	let enabled: boolean | undefined;
	f.api.startLiveMeeting.mockResolvedValueOnce({ ...f.status(1), previewEnabled: true });
	f.api.checkpointLiveMeeting.mockResolvedValueOnce({ ...f.status(1), previewEnabled: false });
	f.api.uploadLiveMeetingSegment.mockResolvedValueOnce({ ...f.status(2), previewEnabled: false });
	f.readAudio.mockImplementationOnce(async () => {
		enabled = false;
		return new Uint8Array([1, 2, 3]);
	});
	const awaitPreviewClose = vi.fn().mockResolvedValue(undefined);
	expect(await syncMeetingLive({ ...f, awaitPreviewClose, previewChoice: () => enabled })).toBe(true);
	expect(awaitPreviewClose).toHaveBeenCalledBefore(f.api.checkpointLiveMeeting);
	expect(awaitPreviewClose).toHaveBeenCalledBefore(f.api.finalizeLiveMeeting);
	expect(f.api.checkpointLiveMeeting).toHaveBeenCalledWith("cloud-meeting", "recording", f.signal, false);
	expect(f.api.checkpointLiveMeeting).toHaveBeenCalledBefore(f.api.uploadLiveMeetingSegment);
	expect(f.api.finalizeLiveMeeting).toHaveBeenCalledWith(
		"cloud-meeting",
		{ endedAt, state: "ended", segmentCount: 2, photoCount: 2 },
		f.signal,
	);
});

test.each([
	[" Sa\u0303o Paulo ", "São Paulo"],
	["31.23, 121.47", undefined],
	[undefined, undefined],
])("finalize forwards only an authorized and well-formed optional locality (%s)", async (locality, expected) => {
	const f = setup({ state: "ended", endedAt: Date.now() });
	expect(await syncMeetingLive({ ...f, ...(locality ? { locality } : {}) })).toBe(true);
	expect(f.api.startLiveMeeting.mock.calls[0]?.[0]).not.toHaveProperty("locality");
	const payload = f.api.finalizeLiveMeeting.mock.calls[0]?.[1];
	if (expected) expect(payload).toHaveProperty("locality", expected);
	else expect(payload).not.toHaveProperty("locality");
});

function segmentsOf(count: number, durationMs = 4000) {
	return Array.from({ length: count }, (_, index) => ({ index, durationMs, byteLength: 128044 }));
}

function deviceState(recording: MeetingRecording, patch: Partial<MeetingRecorderState> = {}): MeetingRecorderState {
	return {
		supported: true,
		activeId: null,
		paused: false,
		recordings: [{ ...recording, segments: recording.segments.map((segment) => ({ ...segment })) }],
		...patch,
	};
}

test("256 four-second segments totaling 1024000ms auto-finalize after interruption window when device is stopped", async () => {
	const now = Date.now();
	const duration = 256 * 4000;
	const endedAt = now - MEETING_RESUME_WINDOW_MS - 1000;
	const f = setup({
		state: "interrupted",
		startedAt: endedAt - duration,
		endedAt,
		durationMs: duration,
		savedDurationMs: duration,
		segments: segmentsOf(256),
	});
	f.api.liveMeeting.mockResolvedValueOnce({ ...f.status(256), captureState: "interrupted" });
	expect(
		await syncMeetingLive({
			...f,
			meetingId: "cloud-meeting",
			getDeviceState: () => deviceState(f.recording),
		}),
	).toBe(true);
	expect(f.readAudio).not.toHaveBeenCalled();
	expect(f.drainPhotos).toHaveBeenCalledOnce();
	expect(f.api.finalizeLiveMeeting).toHaveBeenCalledExactlyOnceWith(
		"cloud-meeting",
		{ endedAt, state: "interrupted", segmentCount: 256, photoCount: 2 },
		f.signal,
	);
});

test("another active paused recording does not block finalizing a stopped 256-segment recording", async () => {
	const now = Date.now();
	const duration = 256 * 4000;
	const endedAt = now - MEETING_RESUME_WINDOW_MS - 1000;
	const f = setup({
		state: "interrupted",
		startedAt: endedAt - duration,
		endedAt,
		durationMs: duration,
		savedDurationMs: duration,
		segments: segmentsOf(256),
	});
	f.api.liveMeeting.mockResolvedValueOnce({ ...f.status(256), captureState: "interrupted" });
	expect(
		await syncMeetingLive({
			...f,
			meetingId: "cloud-meeting",
			getDeviceState: () => deviceState(f.recording, { activeId: "other-recording", paused: true }),
		}),
	).toBe(true);
	expect(f.api.finalizeLiveMeeting).toHaveBeenCalledExactlyOnceWith(
		"cloud-meeting",
		{ endedAt, state: "interrupted", segmentCount: 256, photoCount: 2 },
		f.signal,
	);
});

test.each([
	["active recording", "preview", (r: MeetingRecording) => deviceState(r, { activeId: r.id, paused: false })],
	["paused recording", "preview", (r: MeetingRecording) => deviceState(r, { activeId: r.id, paused: true })],
	["resuming state", "photos", (r: MeetingRecording) => deviceState({ ...r, state: "recording", endedAt: null })],
	["unavailable or busy device state", "preview", () => undefined],
	["endedAt changed", "preview", (r: MeetingRecording) => deviceState({ ...r, endedAt: (r.endedAt ?? 0) + 1000 })],
	[
		"savedDurationMs changed",
		"preview",
		(r: MeetingRecording) => deviceState({ ...r, savedDurationMs: r.savedDurationMs + 4000 }),
	],
	[
		"segment appended",
		"preview",
		(r: MeetingRecording) =>
			deviceState({
				...r,
				savedDurationMs: r.savedDurationMs + 4000,
				segments: [...r.segments, { index: 256, durationMs: 4000, byteLength: 128044 }],
			}),
	],
	["recording removed", "photos", (r: MeetingRecording) => deviceState(r, { recordings: [] })],
] as const)("skips finalize when device state changes during async wait (%s)", async (_label, stage, nextState) => {
	const now = Date.now();
	const duration = 256 * 4000;
	const endedAt = now - MEETING_RESUME_WINDOW_MS - 1000;
	const f = setup({
		state: "interrupted",
		startedAt: endedAt - duration,
		endedAt,
		durationMs: duration,
		savedDurationMs: duration,
		segments: segmentsOf(256),
	});
	f.api.liveMeeting.mockResolvedValueOnce({ ...f.status(256), captureState: "interrupted" });
	let current: MeetingRecorderState | undefined = deviceState(f.recording);
	const drainPhotos = vi.fn(async () => {
		if (stage === "photos") current = nextState(f.recording);
		return 2;
	});
	const awaitPreviewClose = vi.fn(async () => {
		if (stage === "preview") current = nextState(f.recording);
	});
	expect(
		await syncMeetingLive({
			...f,
			meetingId: "cloud-meeting",
			drainPhotos,
			awaitPreviewClose,
			getDeviceState: () => current,
		}),
	).toBe(false);
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
});

test("skips finalize when segment indices are non-contiguous even if server cursor matches length", async () => {
	const now = Date.now();
	const duration = 256 * 4000;
	const endedAt = now - MEETING_RESUME_WINDOW_MS - 1000;
	const segments = segmentsOf(256);
	segments[127] = { index: 256, durationMs: 4000, byteLength: 128044 };
	const f = setup({
		state: "interrupted",
		startedAt: endedAt - duration,
		endedAt,
		durationMs: duration,
		savedDurationMs: duration,
		segments,
	});
	f.api.liveMeeting.mockResolvedValueOnce({ ...f.status(256), captureState: "interrupted" });
	expect(
		await syncMeetingLive({
			...f,
			meetingId: "cloud-meeting",
			getDeviceState: () => deviceState(f.recording),
		}),
	).toBe(false);
	expect(f.drainPhotos).not.toHaveBeenCalled();
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
});

test("skips finalize when savedDurationMs disagrees with segment durations or server cursor exceeds local segments", async () => {
	const now = Date.now();
	const duration = 256 * 4000;
	const endedAt = now - MEETING_RESUME_WINDOW_MS - 1000;
	const f = setup({
		state: "interrupted",
		startedAt: endedAt - duration,
		endedAt,
		durationMs: duration,
		savedDurationMs: duration,
		segments: segmentsOf(255),
	});
	f.api.liveMeeting.mockResolvedValueOnce({ ...f.status(255), captureState: "interrupted" });
	expect(
		await syncMeetingLive({
			...f,
			meetingId: "cloud-meeting",
			getDeviceState: () => deviceState(f.recording),
		}),
	).toBe(false);
	expect(f.drainPhotos).not.toHaveBeenCalled();
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();

	f.api.liveMeeting.mockResolvedValueOnce({ ...f.status(256), captureState: "interrupted" });
	expect(
		await syncMeetingLive({
			...f,
			meetingId: "cloud-meeting",
			getDeviceState: () => deviceState(f.recording),
		}),
	).toBe(false);
	expect(f.drainPhotos).not.toHaveBeenCalled();
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
});

test.each([
	["recording", null, false],
	["interrupted", Date.now() - 1000, false],
	["interrupted", Date.now() - MEETING_RESUME_WINDOW_MS, true],
	["ended", Date.now(), true],
] as const)("only a non-resumable primary track is handed off after %s at %s", async (state, endedAt, eligible) => {
	const f = setup({ state, endedAt });
	const device = { supported: true, activeId: null, recordings: [f.recording] };
	expect(await syncMeetingLive({ ...f, getDeviceState: () => device })).toBe(eligible);
	expect(f.api.uploadLiveMeetingSegment).toHaveBeenCalledWith(
		"cloud-meeting",
		1,
		expect.objectContaining({ type: "audio/wav" }),
		f.signal,
		eligible ? { background: true } : undefined,
	);
	expect(f.api.finalizeLiveMeeting).toHaveBeenCalledTimes(eligible ? 1 : 0);
});

test("a stale stop snapshot cannot hand off audio or seal after the device resumed", async () => {
	const f = setup({ state: "ended", endedAt: Date.now() });
	const device = { supported: true, activeId: f.recording.id, recordings: [f.recording] };
	expect(await syncMeetingLive({ ...f, getDeviceState: () => device })).toBe(false);
	expect(f.api.uploadLiveMeetingSegment.mock.calls[0]?.[4]).toBeUndefined();
	expect(f.api.finalizeLiveMeeting).not.toHaveBeenCalled();
});

test("backlog upload activity cannot suppress the primary recorder heartbeat", async () => {
	const f = setup();
	f.api.startLiveMeeting.mockResolvedValueOnce({
		...f.status(1),
		captureConfirmedAt: Date.now() + 120000,
		serverAtMs: Date.now() + 181000,
	});
	await syncMeetingLive({ ...f, captureState: "recording" });
	expect(f.api.checkpointLiveMeeting).toHaveBeenCalledBefore(f.api.uploadLiveMeetingSegment);
	expect(f.api.checkpointLiveMeeting.mock.calls.map(([, state]) => state)).toEqual(["recording"]);
});

test("a fast device clock cannot force a checkpoint on each sync pass", async () => {
	const f = setup();
	f.api.startLiveMeeting.mockResolvedValueOnce({ ...f.status(1), captureConfirmedAt: 1000, serverAtMs: 2000 });
	await syncMeetingLive({ ...f, captureState: "recording" });
	expect(f.api.checkpointLiveMeeting).not.toHaveBeenCalled();
});

test("draining an ended capture does not send a recording heartbeat", async () => {
	const f = setup({ state: "ended", endedAt: Date.now() });
	f.api.startLiveMeeting.mockResolvedValueOnce({
		...f.status(1),
		captureConfirmedAt: 1000,
		serverAtMs: 120000,
		previewEnabled: true,
	});
	expect(await syncMeetingLive({ ...f, previewChoice: () => false })).toBe(true);
	expect(f.api.checkpointLiveMeeting).not.toHaveBeenCalled();
});
