// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { ApiClient, ApiError } from "@yonder/api-client";
import type { LiveMeetingProgress } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import {
	MEETING_RESUME_WINDOW_MS,
	type MeetingRecorderController,
	type MeetingRecording,
} from "../features/meetings/index.ts";
import { withPendingRecordings } from "../features/meetings/pending-recordings.ts";
import { useMeetingLive } from "./use-meeting-live.ts";

const client = new ApiClient({
	clientKind: "shell",
	baseUrl: "https://example.test",
	appVersion: "1",
	tokens: { getAccessToken: () => null, setAccessToken: () => {} },
	backgroundTasks: { relay: vi.fn(), upload: vi.fn() },
	refreshAccessToken: async () => "renewed",
});
const { api, drainPhotos, preview, submitted, read } = vi.hoisted(() => ({
	api: {
		startLiveMeeting: vi.fn(),
		checkpointLiveMeeting: vi.fn(),
		liveMeeting: vi.fn(),
		uploadLiveMeetingSegment: vi.fn(),
		uploadMeetingLivePhoto: vi.fn(),
		finalizeLiveMeeting: vi.fn(),
	},
	drainPhotos: vi.fn<typeof import("../lib/meeting-photos.ts").drainMeetingPhotos>(async () => 0),
	preview: vi.fn(() => ({ sentences: [], error: null })),
	submitted: vi.fn(),
	read: vi.fn(),
}));
type StateListener = (event: { type: string; captureState: string; meetingId: string }) => void;
const realtime = { subscribeEvents: vi.fn((_listener: StateListener) => () => {}) };
vi.mock("@yonder/ui-data", () => ({
	keys: {
		items: { all: () => ["items"] },
		meetings: { all: () => ["meetings"] },
		messages: { latest: (id: string) => ["messages", id, "latest"] },
	},
	useData: () => ({
		api,
		realtime,
		client,
		storage: {
			get: (key: string) => {
				read(key);
				return submitted.mock.calls.find(([storedKey]) => storedKey === key)?.[1] ?? null;
			},
			set: submitted,
			remove: vi.fn(),
		},
	}),
	useDataQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("../lib/meeting-photos.ts", () => ({ drainMeetingPhotos: drainPhotos, listMeetingPhotos: async () => [] }));
vi.mock("./use-meeting-preview.ts", () => ({ useMeetingPreview: preview }));

function progress(localId: string, transcript: string, nextSegmentIndex = 1): LiveMeetingProgress {
	return {
		meetingId: `cloud-${localId}`,
		nextSegmentIndex,
		committedThroughSegmentIndex: transcript ? nextSegmentIndex - 1 : -1,
		transcript,
		captureState: "recording",
		lastClientSeenAt: Date.now(),
		errorCode: null,
		recording: true,
	};
}

function recorder(id: string): MeetingRecorderController {
	const recording: MeetingRecording = {
		id,
		ownerId: "owner",
		conversationId: "chat",
		title: "Meeting",
		transportMode: "live",
		state: "recording",
		startedAt: 1,
		endedAt: null,
		durationMs: 4000,
		savedDurationMs: 4000,
		sampleRate: 16000,
		channels: 1,
		segments: [{ index: 0, durationMs: 4000, byteLength: 128044 }],
		error: null,
	};
	return {
		state: { activeId: id, recordings: [recording], supported: true },
		ready: true,
		busy: false,
		start: vi.fn(),
		stop: vi.fn(),
		reload: vi.fn(),
		readAudio: vi.fn().mockResolvedValue(new Uint8Array([1])),
	};
}

test.each([0, 14])("62s of idle live sync with %i submitted recordings", async (count) => {
	vi.useFakeTimers();
	const local = recorder("sample");
	const [sample] = local.state.recordings;
	if (!sample) throw new Error("Missing recording");
	local.state.activeId = null;
	local.state.recordings = Array.from({ length: count }, (_, index): MeetingRecording => {
		const id = `saved-${index}`;
		submitted(`meeting-live-submitted.owner.${id}`, "1");
		return { ...sample, id, state: "ended", endedAt: 4001 };
	});
	// Each poll reads ready once. Exclude mount and rendering the pending list.
	const checks = vi.fn(() => true);
	Object.defineProperty(local, "ready", { get: checks });
	const { unmount } = renderHook(() => useMeetingLive("owner", local));
	try {
		await act(async () => undefined);
		checks.mockClear();
		read.mockClear();
		await act(async () => vi.advanceTimersByTimeAsync(62_000));
		expect({ checks: checks.mock.calls.length, storageReads: read.mock.calls.length }).toEqual({
			checks: count ? 4 : 0,
			storageReads: count * 4,
		});
		expect(api.startLiveMeeting).not.toHaveBeenCalled();
	} finally {
		unmount();
		vi.useRealTimers();
		submitted.mockClear();
		read.mockClear();
	}
});

test("a late recorder and the first audio wake sync without following 100ms level updates", async () => {
	vi.useFakeTimers();
	const capture = recorder("live");
	const [sample] = capture.state.recordings;
	if (!sample) throw new Error("Missing recording");
	const empty = { ...capture, state: { ...capture.state, activeId: null, recordings: [] } };
	const { rerender, unmount } = renderHook<ReturnType<typeof useMeetingLive>, MeetingRecorderController>(
		(device) => useMeetingLive("owner", device),
		{
			initialProps: { ...empty, ready: false },
		},
	);
	const active = (durationMs: number) => ({
		...capture,
		state: { ...capture.state, recordings: [{ ...sample, durationMs, savedDurationMs: 0, segments: [] }] },
	});
	api.startLiveMeeting.mockResolvedValue(progress("live", "", 0));
	api.liveMeeting.mockResolvedValue(progress("live", "", 0));
	try {
		rerender(empty);
		rerender(active(0));
		await act(async () => undefined);
		expect(api.startLiveMeeting).not.toHaveBeenCalled();
		rerender(active(100));
		await act(async () => undefined);
		expect(api.startLiveMeeting).toHaveBeenCalledTimes(1);
		for (let i = 1; i <= 10; i++) {
			rerender(active(100 + 100 * i));
			await act(async () => vi.advanceTimersByTimeAsync(100));
		}
		expect(api.liveMeeting).toHaveBeenCalledTimes(1);
	} finally {
		unmount();
		vi.useRealTimers();
		for (const mock of Object.values(api)) mock.mockReset();
	}
});

test("restored history wakes once, rechecks external markers and honors retry backoff", async () => {
	vi.useFakeTimers();
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	const local = recorder("restored");
	const [sample] = local.state.recordings;
	if (!sample) throw new Error("Missing recording");
	const empty = { ...local, state: { ...local.state, activeId: null, recordings: [] } };
	const { rerender, unmount } = renderHook<ReturnType<typeof useMeetingLive>, MeetingRecorderController>(
		(device) => useMeetingLive("owner", device),
		{
			initialProps: empty,
		},
	);
	const key = "meeting-live-submitted.owner.restored";
	submitted(key, "1");
	api.startLiveMeeting.mockRejectedValue(new Error("offline"));
	try {
		rerender({ ...local, state: { ...empty.state, recordings: [{ ...sample, state: "ended", endedAt: 4001 }] } });
		read.mockClear();
		await act(async () => {
			window.dispatchEvent(new Event("focus"));
			document.dispatchEvent(new Event("visibilitychange"));
			window.dispatchEvent(new Event("pageshow"));
			window.dispatchEvent(new Event("yonder-foreground"));
		});
		expect(read).toHaveBeenCalledExactlyOnceWith(key);
		// The storage changed without a new recorder snapshot (e.g. in another tab).
		submitted.mockClear();
		await act(async () => vi.advanceTimersByTimeAsync(15_000));
		expect(api.startLiveMeeting).toHaveBeenCalledTimes(1);
		window.dispatchEvent(new Event("focus"));
		await act(async () => vi.advanceTimersByTimeAsync(3999));
		expect(api.startLiveMeeting).toHaveBeenCalledTimes(1);
		await act(async () => vi.advanceTimersByTimeAsync(1));
		expect(api.startLiveMeeting).toHaveBeenCalledTimes(2);
		window.dispatchEvent(new Event("online"));
		await act(async () => undefined);
		expect(api.startLiveMeeting).toHaveBeenCalledTimes(3);
	} finally {
		unmount();
		focus.mockRestore();
		vi.useRealTimers();
		api.startLiveMeeting.mockReset();
		submitted.mockClear();
		read.mockClear();
	}
});

test.each(["interrupted", "ended"] as const)(
	"a sealed %s receipt for 30 of 344 segments cannot confirm the local recording or spin",
	async (captureState) => {
		vi.useFakeTimers();
		const local = recorder("long");
		const recording = local.state.recordings[0];
		if (!recording) throw new Error("Missing recording");
		recording.durationMs = recording.savedDurationMs = 1_372_396;
		recording.segments = Array.from({ length: 344 }, (_, index) => ({
			index,
			durationMs: index === 343 ? 396 : 4000,
			byteLength: 128044,
		}));
		const closed = { ...progress("long", "", 30), recording: false, captureState };
		api.startLiveMeeting.mockResolvedValue(closed);
		api.liveMeeting.mockResolvedValue(closed);
		const { result, rerender, unmount } = renderHook((device) => useMeetingLive("owner", device), {
			initialProps: local,
		});
		try {
			await act(async () => undefined);
			expect(local.stop).toHaveBeenCalledTimes(captureState === "ended" ? 1 : 0);
			const ended = { ...recording, state: "ended" as const, endedAt: recording.startedAt + recording.durationMs };
			rerender({ ...local, state: { ...local.state, activeId: null, recordings: [ended] } });
			window.dispatchEvent(new Event("online"));
			await act(async () => vi.advanceTimersByTimeAsync(60_000));
			expect(submitted).not.toHaveBeenCalled();
			expect(result.current.pendingRecordings.recordings).toMatchObject([{ id: "long", state: "failed" }]);
			expect(api.startLiveMeeting).toHaveBeenCalledOnce();
			expect(api.liveMeeting).not.toHaveBeenCalled();
			expect(local.readAudio).not.toHaveBeenCalled();
		} finally {
			unmount();
			vi.useRealTimers();
			for (const mock of Object.values(api)) mock.mockReset();
			submitted.mockReset();
		}
	},
);

test("a stopped recording appears as an owner message before there is a cloud ID", () => {
	const capture = recorder("local");
	const [recording] = capture.state.recordings;
	if (!recording) throw new Error("Missing fixture recording");
	const { result, unmount } = renderHook(() =>
		useMeetingLive("owner", {
			...capture,
			state: { ...capture.state, activeId: null, recordings: [{ ...recording, state: "ended", endedAt: 4001 }] },
		}),
	);
	try {
		expect(result.current.pendingRecordings.recordings).toMatchObject([
			{ id: "local", state: "queued", meetingId: undefined },
		]);
		expect(
			withPendingRecordings(undefined, result.current.pendingRecordings.recordings, "chat", "owner"),
		).toMatchObject([{ senderId: "owner", recordingSync: "queued", meeting: { id: "local" } }]);
	} finally {
		unmount();
		api.startLiveMeeting.mockReset();
	}
});

test("a legacy server never receives a meeting preview socket and a negotiated server does", async () => {
	vi.useFakeTimers();
	const local = recorder("local");
	const status = { ...progress("local", ""), previewEnabled: true };
	api.startLiveMeeting.mockResolvedValueOnce(status);
	api.liveMeeting.mockResolvedValueOnce({ ...status, previewTransport: "stream" });
	const { unmount } = renderHook(() => useMeetingLive("owner", local));
	try {
		await act(async () => undefined);
		expect(preview).toHaveBeenLastCalledWith("owner", "local", false, undefined, false, expect.any(Map), false, false);
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(preview).toHaveBeenLastCalledWith(
			"owner",
			"local",
			true,
			"cloud-local",
			false,
			expect.any(Map),
			true,
			false,
		);
	} finally {
		unmount();
		vi.useRealTimers();
		api.startLiveMeeting.mockReset();
		api.liveMeeting.mockReset();
		preview.mockClear();
	}
});

test("successive recordings isolate late status and transcripts by local recording ID", async () => {
	vi.useFakeTimers();
	api.startLiveMeeting.mockImplementation(async ({ clientRecordingId }: { clientRecordingId: string }) =>
		progress(clientRecordingId, `Text for ${clientRecordingId}`),
	);
	let finishOld: (status: LiveMeetingProgress) => void = () => undefined;
	api.liveMeeting.mockImplementationOnce(
		() =>
			new Promise<LiveMeetingProgress>((resolve) => {
				finishOld = resolve;
			}),
	);
	const { result, rerender, unmount } = renderHook(({ id }) => useMeetingLive("owner", recorder(id)), {
		initialProps: { id: "first" },
	});
	try {
		await act(async () => undefined);
		expect(result.current.caption).toMatchObject({ recordingId: "first", text: "Text for first" });
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(api.liveMeeting).toHaveBeenCalledWith("cloud-first", expect.any(AbortSignal));
		rerender({ id: "second" });
		expect(result.current.caption).toBeNull();
		expect(result.current.audioAccepted).toBe(false);
		await act(async () => finishOld(progress("first", "Late first transcript")));
		expect(result.current.caption?.recordingId).not.toBe("first");
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(result.current.caption).toMatchObject({ recordingId: "second", text: "Text for second" });
		expect(api.startLiveMeeting.mock.calls.map(([input]) => input.clientRecordingId)).toEqual(["first", "second"]);
	} finally {
		unmount();
		vi.useRealTimers();
		api.startLiveMeeting.mockReset();
		api.liveMeeting.mockReset();
	}
});

test.each(["status", "finalize"] as const)(
	"prior %s stays pending while both new segments are acknowledged and the first new caption appears",
	async (held) => {
		vi.useFakeTimers();
		const first = recorder("first");
		const second = recorder("second");
		const [firstRecording] = first.state.recordings;
		const [secondRecording] = second.state.recordings;
		if (!firstRecording || !secondRecording) throw new Error("Missing fixture recording");
		const ended: MeetingRecording = { ...firstRecording, state: "ended", endedAt: 5000 };
		const stopped = { ...first, state: { ...first.state, activeId: null, recordings: [ended] } };
		const extra = { ...ended, id: "other-backlog" };
		const newCapture = (withSecondSegment: boolean) => ({
			...second,
			state: {
				...second.state,
				recordings: [
					ended,
					withSecondSegment
						? {
								...secondRecording,
								segments: [...secondRecording.segments, { index: 1, durationMs: 4000, byteLength: 128044 }],
							}
						: secondRecording,
					extra,
				],
			},
		});
		let release: (() => void) | undefined;
		let acknowledged = 0;
		let showCaption = false;
		api.startLiveMeeting.mockImplementation(async ({ clientRecordingId }: { clientRecordingId: string }) =>
			progress(clientRecordingId, "", clientRecordingId === "second" ? 0 : 1),
		);
		api.liveMeeting.mockImplementation((id: string) => {
			if (id === "cloud-first" && held === "status" && !release) {
				return new Promise<LiveMeetingProgress>((resolve) => {
					release = () => resolve(progress("first", "Old text must not be displayed"));
				});
			}
			return Promise.resolve(
				id === "cloud-first"
					? progress("first", "Old text")
					: progress("second", showCaption ? "New synthetic caption" : "", acknowledged),
			);
		});
		api.uploadLiveMeetingSegment.mockImplementation(async (id: string, index: number) => {
			expect(id).toBe("cloud-second");
			expect(index).toBe(acknowledged++);
			return progress("second", "", acknowledged);
		});
		api.finalizeLiveMeeting.mockImplementation((id: string) => {
			if (id === "cloud-first" && held === "finalize" && !release) {
				return new Promise<void>((resolve) => {
					release = resolve;
				});
			}
			return Promise.resolve();
		});
		const { result, rerender, unmount } = renderHook(({ capture }) => useMeetingLive("owner", capture), {
			initialProps: { capture: first },
		});
		try {
			await act(async () => undefined);
			rerender({ capture: stopped });
			await act(async () => vi.advanceTimersByTimeAsync(1000));
			expect(release).toBeTypeOf("function");
			const pending = result.current.pendingRecordings.recordings;
			const drafts = withPendingRecordings(undefined, pending, "chat", "owner");
			const draft = drafts?.[0];
			expect(drafts).toMatchObject([{ senderId: "owner", pending: true, meeting: { id: "cloud-first" } }]);
			if (!draft) throw new Error("Stopped recording missing from source chat");
			expect(withPendingRecordings(undefined, pending, "wrong-chat", "owner")).toBeUndefined();
			const server = { ...draft, id: "message-server", pending: false };
			expect(withPendingRecordings([server], pending, "chat", "owner")).toEqual([server]);

			rerender({ capture: newCapture(false) });
			await act(async () => vi.advanceTimersByTimeAsync(1000));
			expect(result.current.audioAccepted).toBe(true);
			expect(acknowledged).toBe(1);
			expect(result.current.caption).toBeNull();
			rerender({ capture: newCapture(true) });
			await act(async () => vi.advanceTimersByTimeAsync(1000));
			expect(acknowledged).toBe(2);
			expect(result.current.caption).toBeNull();
			showCaption = true;
			await act(async () => vi.advanceTimersByTimeAsync(1000));
			expect(result.current.caption).toMatchObject({
				recordingId: "second",
				text: "New synthetic caption",
				segmentIndex: 1,
			});
			expect(submitted).not.toHaveBeenCalled();
			expect(api.startLiveMeeting.mock.calls.map(([input]) => input.clientRecordingId)).toEqual(["first", "second"]);
			expect(api.liveMeeting.mock.calls.filter(([id]) => id === "cloud-first")).toHaveLength(1);
			expect(api.uploadLiveMeetingSegment.mock.calls.map(([id, index]) => [id, index])).toEqual([
				["cloud-second", 0],
				["cloud-second", 1],
			]);

			await act(async () => release?.());
			expect(api.finalizeLiveMeeting).toHaveBeenCalledExactlyOnceWith(
				"cloud-first",
				{ endedAt: 5000, state: "ended", segmentCount: 1, photoCount: 0 },
				expect.any(AbortSignal),
			);
			expect(submitted).toHaveBeenCalledExactlyOnceWith("meeting-live-submitted.owner.first", "1");
			expect(result.current.pendingRecordings.recordings.find(({ id }) => id === "first")?.state).toBe("submitted");
			await act(async () => result.current.pendingRecordings.confirm("chatConfirmed", ["cloud-first"]));
			expect(result.current.pendingRecordings.recordings.find(({ id }) => id === "first")?.chatConfirmed).toBe(true);
			await act(async () => result.current.pendingRecordings.confirm("taskConfirmed", ["cloud-first"]));
			expect(result.current.pendingRecordings.recordings.some(({ id }) => id === "first")).toBe(false);
			expect(result.current.caption).toMatchObject({ recordingId: "second", text: "New synthetic caption" });
		} finally {
			unmount();
			vi.useRealTimers();
			for (const mock of Object.values(api)) mock.mockReset();
			submitted.mockReset();
		}
	},
);

test("two in-flight recordings cap rapid switching and sign-out fences both late responses", async () => {
	vi.useFakeTimers();
	const pending: { signal: AbortSignal; release: () => void }[] = [];
	const hold = (signal: AbortSignal, status: LiveMeetingProgress) =>
		new Promise<LiveMeetingProgress>((resolve) => {
			pending.push({ signal, release: () => resolve(status) });
		});
	api.startLiveMeeting.mockImplementation(
		({ clientRecordingId }: { clientRecordingId: string }, signal: AbortSignal) =>
			clientRecordingId === "first"
				? Promise.resolve(progress("first", "Original"))
				: hold(signal, progress(clientRecordingId, "", 0)),
	);
	api.liveMeeting.mockImplementation((_id: string, signal: AbortSignal) => hold(signal, progress("first", "Stale")));
	const { result, rerender, unmount } = renderHook<
		ReturnType<typeof useMeetingLive>,
		{ owner: string | null; capture: MeetingRecorderController }
	>(({ owner, capture }) => useMeetingLive(owner, capture), {
		initialProps: { owner: "owner", capture: recorder("first") },
	});
	try {
		await act(async () => undefined);
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		rerender({ owner: "owner", capture: recorder("second") });
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(pending).toHaveLength(2);
		rerender({ owner: "owner", capture: recorder("third") });
		await act(async () => vi.advanceTimersByTimeAsync(2000));
		expect(api.startLiveMeeting.mock.calls.map(([input]) => input.clientRecordingId)).toEqual(["first", "second"]);
		expect(pending.every(({ signal }) => !signal.aborted)).toBe(true);
		rerender({ owner: null, capture: recorder("third") });
		expect(pending.every(({ signal }) => signal.aborted)).toBe(true);
		await act(async () => {
			for (const item of pending) item.release();
			await vi.advanceTimersByTimeAsync(3000);
		});
		expect(result.current.caption).toBeNull();
		expect(api.uploadLiveMeetingSegment).not.toHaveBeenCalled();
		expect(api.finalizeLiveMeeting).not.toHaveBeenCalled();
		expect(submitted).not.toHaveBeenCalled();
	} finally {
		unmount();
		vi.useRealTimers();
		for (const mock of Object.values(api)) mock.mockReset();
		submitted.mockReset();
	}
});

function interrupted256(id: string, endedAt: number): MeetingRecording {
	const duration = 256 * 4000;
	return {
		id,
		ownerId: "owner",
		conversationId: "chat",
		title: "Meeting",
		transportMode: "live",
		state: "interrupted",
		startedAt: endedAt - duration,
		endedAt,
		durationMs: duration,
		savedDurationMs: duration,
		sampleRate: 16000,
		channels: 1,
		segments: Array.from({ length: 256 }, (_, index) => ({ index, durationMs: 4000, byteLength: 128044 })),
		error: null,
	};
}

test("256 four-second segments totaling 1024000ms auto-finalize after interruption window when stopped", async () => {
	vi.useFakeTimers();
	const endedAt = Date.now() - MEETING_RESUME_WINDOW_MS - 1000;
	const recording = interrupted256("interrupted-256", endedAt);
	const capture: MeetingRecorderController = {
		...recorder(recording.id),
		state: { supported: true, activeId: null, paused: false, recordings: [recording] },
	};
	api.startLiveMeeting.mockResolvedValueOnce({ ...progress(recording.id, "", 256), captureState: "interrupted" });
	api.finalizeLiveMeeting.mockResolvedValueOnce(undefined);
	const { unmount } = renderHook(() => useMeetingLive("owner", capture));
	try {
		await act(async () => undefined);
		expect(api.finalizeLiveMeeting).toHaveBeenCalledExactlyOnceWith(
			"cloud-interrupted-256",
			{ endedAt, state: "interrupted", segmentCount: 256, photoCount: 0 },
			expect.any(AbortSignal),
		);
		expect(submitted).toHaveBeenCalledExactlyOnceWith("meeting-live-submitted.owner.interrupted-256", "1");
	} finally {
		unmount();
		vi.useRealTimers();
		for (const mock of Object.values(api)) mock.mockReset();
		drainPhotos.mockReset().mockResolvedValue(0);
		submitted.mockReset();
	}
});

test.each([
	[
		"active recording",
		(base: MeetingRecorderController, r: MeetingRecording): MeetingRecorderController => ({
			...base,
			state: { ...base.state, activeId: r.id, paused: false },
		}),
	],
	[
		"paused recording",
		(base: MeetingRecorderController, r: MeetingRecording): MeetingRecorderController => ({
			...base,
			state: { ...base.state, activeId: r.id, paused: true },
		}),
	],
	[
		"resuming recording state",
		(base: MeetingRecorderController, r: MeetingRecording): MeetingRecorderController => ({
			...base,
			state: {
				...base.state,
				activeId: null,
				recordings: base.state.recordings.map((item) =>
					item.id === r.id ? { ...item, state: "recording", endedAt: null } : item,
				),
			},
		}),
	],
	[
		"busy recorder action",
		(base: MeetingRecorderController): MeetingRecorderController => ({
			...base,
			busy: true,
		}),
	],
	[
		"endedAt changed",
		(base: MeetingRecorderController, r: MeetingRecording): MeetingRecorderController => ({
			...base,
			state: {
				...base.state,
				recordings: base.state.recordings.map((item) =>
					item.id === r.id ? { ...item, endedAt: (r.endedAt ?? 0) + 1000 } : item,
				),
			},
		}),
	],
	[
		"savedDurationMs changed",
		(base: MeetingRecorderController, r: MeetingRecording): MeetingRecorderController => ({
			...base,
			state: {
				...base.state,
				recordings: base.state.recordings.map((item) =>
					item.id === r.id ? { ...item, savedDurationMs: r.savedDurationMs + 4000 } : item,
				),
			},
		}),
	],
	[
		"segment appended",
		(base: MeetingRecorderController, r: MeetingRecording): MeetingRecorderController => ({
			...base,
			state: {
				...base.state,
				recordings: base.state.recordings.map((item) =>
					item.id === r.id
						? {
								...item,
								savedDurationMs: r.savedDurationMs + 4000,
								segments: [...item.segments, { index: 256, durationMs: 4000, byteLength: 128044 }],
							}
						: item,
				),
			},
		}),
	],
] as const)(
	"skips stale finalize (%s) without marking submitted and continues queued backlog",
	async (label, mutate) => {
		vi.useFakeTimers();
		const endedAt = Date.now() - MEETING_RESUME_WINDOW_MS - 1000;
		const stale = interrupted256("stale-256", endedAt);
		const queued: MeetingRecording = {
			id: "next-queued",
			ownerId: "owner",
			conversationId: "chat",
			title: "Next",
			transportMode: "live",
			state: "ended",
			startedAt: endedAt,
			endedAt: endedAt + 4000,
			durationMs: 4000,
			savedDurationMs: 4000,
			sampleRate: 16000,
			channels: 1,
			segments: [{ index: 0, durationMs: 4000, byteLength: 128044 }],
			error: null,
		};
		const base: MeetingRecorderController = {
			...recorder(stale.id),
			state: { supported: true, activeId: null, paused: false, recordings: [stale, queued] },
		};
		let releasePhotos: (() => void) | undefined;
		drainPhotos.mockImplementationOnce(
			() =>
				new Promise<number>((resolve) => {
					releasePhotos = () => resolve(0);
				}),
		);
		api.startLiveMeeting.mockImplementation(async ({ clientRecordingId }: { clientRecordingId: string }) =>
			clientRecordingId === "stale-256"
				? { ...progress("stale-256", "", 256), captureState: "interrupted" }
				: progress(clientRecordingId, "", 1),
		);
		api.liveMeeting.mockImplementation(async (meetingId: string) =>
			meetingId === "cloud-stale-256"
				? { ...progress("stale-256", "", 256), captureState: "interrupted" }
				: progress("next-queued", "", 1),
		);
		api.finalizeLiveMeeting.mockResolvedValue(undefined);
		const { rerender, unmount } = renderHook(({ capture }) => useMeetingLive("owner", capture), {
			initialProps: { capture: base },
		});
		try {
			await act(async () => undefined);
			expect(releasePhotos).toBeTypeOf("function");
			const updated = mutate(base, stale);
			rerender({ capture: updated });
			await act(async () => releasePhotos?.());
			expect(api.finalizeLiveMeeting).not.toHaveBeenCalledWith("cloud-stale-256", expect.anything(), expect.anything());
			expect(submitted).not.toHaveBeenCalledWith("meeting-live-submitted.owner.stale-256", "1");

			if (label === "busy recorder action") {
				rerender({ capture: { ...updated, busy: false } });
			}
			await act(async () => vi.advanceTimersByTimeAsync(1000));
			expect(api.finalizeLiveMeeting).toHaveBeenCalledWith(
				"cloud-next-queued",
				{ endedAt: queued.endedAt, state: "ended", segmentCount: 1, photoCount: 0 },
				expect.any(AbortSignal),
			);
			expect(submitted).toHaveBeenCalledWith("meeting-live-submitted.owner.next-queued", "1");
			expect(submitted).not.toHaveBeenCalledWith("meeting-live-submitted.owner.stale-256", "1");
		} finally {
			unmount();
			vi.useRealTimers();
			for (const mock of Object.values(api)) mock.mockReset();
			drainPhotos.mockReset().mockResolvedValue(0);
			submitted.mockReset();
		}
	},
);

test("incomplete local segments never finalize or mark submitted even with matching server cursor", async () => {
	vi.useFakeTimers();
	const endedAt = Date.now() - MEETING_RESUME_WINDOW_MS - 1000;
	const incomplete = interrupted256("incomplete-256", endedAt);
	incomplete.segments = incomplete.segments.slice(0, 255);
	const capture: MeetingRecorderController = {
		...recorder(incomplete.id),
		state: { supported: true, activeId: null, paused: false, recordings: [incomplete] },
	};
	api.startLiveMeeting.mockResolvedValueOnce({ ...progress(incomplete.id, "", 255), captureState: "interrupted" });
	const { unmount } = renderHook(() => useMeetingLive("owner", capture));
	try {
		await act(async () => undefined);
		expect(api.finalizeLiveMeeting).not.toHaveBeenCalled();
		expect(submitted).not.toHaveBeenCalled();
	} finally {
		unmount();
		vi.useRealTimers();
		for (const mock of Object.values(api)) mock.mockReset();
		drainPhotos.mockReset().mockResolvedValue(0);
		submitted.mockReset();
	}
});

test.each([1799, 1800])(
	"GET does not restart upload status when milestone %i keeps rejecting writes",
	async (index) => {
		vi.useFakeTimers();
		const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
		const device = recorder("milestone");
		const r = device.state.recordings[0];
		if (!r) throw Error("missing recording");
		r.segments = Array.from({ length: index + 1 }, (_, index) => ({ index, durationMs: 4000, byteLength: 128044 }));
		r.state = "ended";
		r.savedDurationMs = r.durationMs = (index + 1) * 4000;
		r.endedAt = r.startedAt + r.durationMs;
		device.state.activeId = null;
		const cursor = progress("milestone", "", index);
		api.startLiveMeeting.mockResolvedValue(cursor);
		api.liveMeeting.mockResolvedValue(cursor);
		const failure = new ApiError({ status: 500, code: "internal", message: "unknown_event_type" });
		let release!: (status: LiveMeetingProgress) => void;
		api.uploadLiveMeetingSegment
			.mockRejectedValueOnce(failure)
			.mockRejectedValueOnce(failure)
			.mockImplementationOnce(
				() =>
					new Promise<LiveMeetingProgress>((resolve) => {
						release = resolve;
					}),
			);
		api.finalizeLiveMeeting.mockResolvedValue({});
		const { result, unmount } = renderHook(() => useMeetingLive("owner", device));
		const pending = () => result.current.pendingRecordings.recordings[0]?.state;
		try {
			await act(async () => undefined);
			expect(pending()).toBe("queued");
			await act(async () => vi.advanceTimersByTimeAsync(4000));
			expect(api.uploadLiveMeetingSegment).toHaveBeenCalledTimes(2);
			await act(async () => vi.advanceTimersByTimeAsync(7999));
			expect(api.uploadLiveMeetingSegment).toHaveBeenCalledTimes(2);
			await act(async () => vi.advanceTimersByTimeAsync(1));
			expect(api.liveMeeting).toHaveBeenCalledTimes(2);
			expect(pending()).toBe("queued");
			expect(submitted).not.toHaveBeenCalled();
			expect(api.uploadLiveMeetingSegment.mock.calls.map(([, i]) => i)).toEqual([index, index, index]);
			await act(async () => release(progress("milestone", "", index + 1)));
			expect(pending()).toBe("submitted");
			expect(api.finalizeLiveMeeting).toHaveBeenCalledTimes(1);
			expect(submitted).toHaveBeenCalledWith("meeting-live-submitted.owner.milestone", "1");
		} finally {
			unmount();
			focus.mockRestore();
			vi.useRealTimers();
			for (const mock of Object.values(api)) mock.mockReset();
			submitted.mockClear();
		}
	},
);

test("a suspended timer catches up on foreground and a stuck fetch releases its upload slot", async () => {
	vi.useFakeTimers();
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	const local = recorder("wake");
	const r = local.state.recordings[0];
	if (!r) throw Error("missing recording");
	r.state = "ended";
	r.endedAt = 4001;
	local.state.activeId = null;
	api.startLiveMeeting
		.mockImplementationOnce(
			(_body, signal: AbortSignal) =>
				new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
		)
		.mockResolvedValue(progress("wake", "", 1));
	api.finalizeLiveMeeting.mockResolvedValue({});
	const { result, unmount } = renderHook(() => useMeetingLive("owner", local));
	try {
		await act(async () => vi.advanceTimersByTimeAsync(120_000));
		expect(result.current.pendingRecordings.recordings[0]?.state).toBe("queued");
		expect(submitted).not.toHaveBeenCalled();
		vi.setSystemTime(Date.now() + 10_000);
		await act(async () => {
			window.dispatchEvent(new Event("yonder-foreground"));
		});
		expect(api.startLiveMeeting).toHaveBeenCalledTimes(2);
		expect(api.finalizeLiveMeeting).toHaveBeenCalledOnce();
		expect(submitted).toHaveBeenCalledWith("meeting-live-submitted.owner.wake", "1");
	} finally {
		unmount();
		focus.mockRestore();
		vi.useRealTimers();
		for (const mock of Object.values(api)) mock.mockReset();
		submitted.mockClear();
	}
});

test.each(["revoke", "replace", "refresh"])(
	"a delayed disk read is bound to its original login during %s",
	async (action) => {
		const capture = recorder("slow");
		const recording = capture.state.recordings[0];
		if (!recording) throw new Error("Missing recording");
		recording.endedAt = 4001;
		recording.state = "ended";
		capture.state.activeId = null;
		const initial = progress("slow", "", 0);
		api.startLiveMeeting.mockResolvedValue(initial);
		api.liveMeeting.mockResolvedValue(initial);
		api.uploadLiveMeetingSegment.mockResolvedValue(progress("slow", "", 1));
		api.finalizeLiveMeeting.mockResolvedValue({});
		let release!: () => void;
		const pending = new Promise<void>((resolve) => {
			release = resolve;
		});
		capture.readAudio = vi.fn(async () => {
			await pending;
			return new Uint8Array([1]);
		});
		await client.setSession({ accessToken: "first" });
		const { unmount } = renderHook(() => useMeetingLive("owner", capture));
		try {
			await act(async () => {});
			expect(capture.readAudio).toHaveBeenCalledTimes(1);
			if (action === "replace") await client.setSession({ accessToken: "second" });
			else if (action === "revoke") client.cancelBackgroundTasks();
			else expect(await client.refreshSession()).toBe(true);
			await act(async () => release());
			if (action !== "refresh") {
				expect(api.uploadLiveMeetingSegment).not.toHaveBeenCalled();
				expect(submitted).not.toHaveBeenCalled();
				// The owner may sign in again without remounting the recorder.
				await client.setSession({ accessToken: "reauthorized" });
				await act(async () => {
					window.dispatchEvent(new Event("online"));
				});
			}
			expect(api.uploadLiveMeetingSegment).toHaveBeenCalledTimes(1);
			expect(submitted).toHaveBeenCalledExactlyOnceWith("meeting-live-submitted.owner.slow", "1");
		} finally {
			unmount();
			for (const mock of Object.values(api)) mock.mockReset();
			submitted.mockReset();
		}
	},
);

test("a stopped primary recording waits for its background photo before sealing", async () => {
	const capture = recorder("photo");
	const recording = capture.state.recordings[0];
	if (!recording) throw new Error("Missing recording");
	recording.state = "ended";
	recording.endedAt = 4001;
	capture.state.activeId = null;
	const image = new Blob(["photo"], { type: "image/jpeg" });
	drainPhotos.mockImplementationOnce(async (ownerId, recordingId, upload) => {
		await upload({ id: "photo", ownerId, recordingId, elapsedMs: 5, image });
		return 1;
	});
	api.startLiveMeeting.mockResolvedValue(progress("photo", ""));
	let release!: () => void;
	api.uploadMeetingLivePhoto.mockReturnValue(
		new Promise<void>((resolve) => {
			release = resolve;
		}),
	);
	const { unmount } = renderHook(() => useMeetingLive("owner", capture));
	try {
		await act(async () => {});
		expect(api.uploadMeetingLivePhoto).toHaveBeenCalledWith("cloud-photo", "photo", 5, image, expect.any(AbortSignal), {
			background: true,
		});
		expect(api.finalizeLiveMeeting).not.toHaveBeenCalled();
		await act(async () => release());
		expect(api.finalizeLiveMeeting).toHaveBeenCalledWith(
			"cloud-photo",
			expect.objectContaining({ photoCount: 1 }),
			expect.any(AbortSignal),
		);
	} finally {
		unmount();
		for (const mock of Object.values(api)) mock.mockReset();
		submitted.mockReset();
	}
});

test("a cloud storage rejection keeps recording locally and retries the same segment only on space recovery", async () => {
	vi.useFakeTimers();
	const device = recorder("full");
	const cursor = progress("full", "", 0);
	api.startLiveMeeting.mockResolvedValue(cursor);
	api.liveMeeting.mockImplementation(async () => progress("full", "", 0));
	api.uploadLiveMeetingSegment
		.mockRejectedValueOnce(
			new ApiError({ status: 413, code: "upload_invalid", message: "full", details: { reason: "storage_limit" } }),
		)
		.mockResolvedValue(progress("full", "", 1));
	const wait = vi.fn<(signal: AbortSignal, resume: () => void) => void>();
	const { result, unmount } = renderHook(() => useMeetingLive("owner", device, undefined, wait));
	try {
		await act(async () => undefined);
		expect(result.current.storageFull).toBe(true);
		expect(result.current.offline).toBe(false);
		act(() => {
			window.dispatchEvent(new Event("online"));
		});
		await act(async () => vi.advanceTimersByTimeAsync(65000));
		expect(api.uploadLiveMeetingSegment).toHaveBeenCalledTimes(1);
		expect(submitted).not.toHaveBeenCalled();
		expect(device.stop).not.toHaveBeenCalled();
		expect(wait).toHaveBeenCalledTimes(1);
		await act(async () => wait.mock.calls[0]?.[1]());
		expect(api.uploadLiveMeetingSegment.mock.calls.map(([, i]) => i)).toEqual([0, 0]);
		expect(result.current.storageFull).toBe(false);
		expect(result.current.audioAccepted).toBe(true);
	} finally {
		unmount();
		vi.useRealTimers();
		for (const mock of Object.values(api)) mock.mockReset();
		submitted.mockReset();
	}
});

test("repeated focus leaves active sync cadence intact, then resumes a missed tick once", async () => {
	vi.useFakeTimers();
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	const device = recorder("cadence");
	const status = progress("cadence", "");
	api.startLiveMeeting.mockResolvedValue(status);
	api.liveMeeting.mockResolvedValue(status);
	const { unmount } = renderHook(() => useMeetingLive("owner", device));
	try {
		for (let i = 0; i < 9; i++) {
			await act(async () => vi.advanceTimersByTimeAsync(100));
			await act(async () => {
				window.dispatchEvent(new Event("focus"));
			});
		}
		expect(api.liveMeeting).not.toHaveBeenCalled();
		vi.setSystemTime(Date.now() + 30_000);
		await act(async () => {
			window.dispatchEvent(new Event("focus"));
			window.dispatchEvent(new Event("yonder-foreground"));
			window.dispatchEvent(new Event("pageshow"));
		});
		expect(api.liveMeeting).toHaveBeenCalledTimes(1);
		await act(async () => vi.advanceTimersByTimeAsync(999));
		expect(api.liveMeeting).toHaveBeenCalledTimes(1);
		await act(async () => vi.advanceTimersByTimeAsync(1));
		expect(api.liveMeeting).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
		focus.mockRestore();
		vi.useRealTimers();
		for (const mock of Object.values(api)) mock.mockReset();
	}
});

test("disabling the recorder cancels live work, ignores a late seal and rechecks the server on return", async () => {
	const capture = recorder("disabled");
	const r = capture.state.recordings[0];
	if (!r) throw new Error("missing recording");
	r.state = "ended";
	r.endedAt = 4001;
	capture.state.activeId = null;
	const status = progress("disabled", "");
	api.startLiveMeeting.mockResolvedValueOnce(status).mockResolvedValueOnce({ ...status, recording: false });
	let finish!: () => void;
	api.finalizeLiveMeeting.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				finish = resolve;
			}),
	);
	const { rerender, unmount } = renderHook((ready) => useMeetingLive("owner", { ...capture, ready }), {
		initialProps: true,
	});
	try {
		await act(async () => {});
		expect(api.finalizeLiveMeeting).toHaveBeenCalledTimes(1);
		rerender(false);
		expect(api.finalizeLiveMeeting.mock.calls[0]?.[2].aborted).toBe(true);
		await act(async () => {
			finish();
			window.dispatchEvent(new Event("online"));
		});
		expect(submitted).not.toHaveBeenCalled();
		await act(async () => rerender(true));
		expect(api.startLiveMeeting).toHaveBeenCalledTimes(2);
		expect(api.finalizeLiveMeeting).toHaveBeenCalledTimes(1);
		expect(submitted).toHaveBeenCalledExactlyOnceWith("meeting-live-submitted.owner.disabled", "1");
	} finally {
		unmount();
		for (const mock of Object.values(api)) mock.mockReset();
		submitted.mockReset();
	}
});

test("a synchronous scan failure waits for an external wake and a disposed wake stays cancelled", async () => {
	vi.useFakeTimers();
	const device = recorder("read-failure");
	const session = vi.spyOn(client, "captureSession").mockImplementationOnce(() => {
		throw new Error("session unavailable");
	});
	api.startLiveMeeting.mockResolvedValue(progress("read-failure", ""));
	const { unmount } = renderHook(() => useMeetingLive("owner", device));
	try {
		await act(async () => vi.advanceTimersByTimeAsync(60_000));
		expect(session).toHaveBeenCalledTimes(1);
		expect(api.startLiveMeeting).not.toHaveBeenCalled();
		await act(async () => {
			window.dispatchEvent(new Event("online"));
		});
		expect(api.startLiveMeeting).toHaveBeenCalledTimes(1);
		window.dispatchEvent(new Event("online"));
		unmount();
		await act(async () => vi.advanceTimersByTimeAsync(60_000));
		expect(session).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
		session.mockRestore();
		vi.useRealTimers();
		for (const mock of Object.values(api)) mock.mockReset();
	}
});

test("remote stop reaches the primary during a pending upload and targets only this meeting", async () => {
	const local = recorder("primary");
	api.startLiveMeeting.mockResolvedValueOnce(progress("primary", "", 0));
	api.uploadLiveMeetingSegment.mockReturnValueOnce(new Promise(() => {}));
	const { unmount } = renderHook(() => useMeetingLive("owner", local));
	try {
		await act(async () => undefined);
		expect(api.uploadLiveMeetingSegment).toHaveBeenCalledOnce();
		const notify = realtime.subscribeEvents.mock.calls.at(-1)?.[0];
		const stopped = { type: "meeting.live.state", captureState: "ended", meetingId: "other" };
		notify?.(stopped);
		expect(local.stop).not.toHaveBeenCalled();
		notify?.({ ...stopped, meetingId: "cloud-primary" });
		notify?.({ ...stopped, meetingId: "cloud-primary" });
		expect(local.stop).toHaveBeenCalledExactlyOnceWith("primary");
		expect(submitted).not.toHaveBeenCalled();
	} finally {
		unmount();
		for (const mock of Object.values(api)) mock.mockReset();
	}
});

test.each(["recording", "interrupted"] as const)(
	"reconnect stops %s primary before sealing the final local snapshot",
	async (state) => {
		vi.useFakeTimers();
		const local = recorder("reconnect");
		const first = local.state.recordings[0];
		if (!first) throw new Error("Missing recording");
		if (state === "interrupted") {
			local.state.activeId = null;
			first.state = state;
			first.endedAt = Date.now();
		}
		const stopping = { ...progress("reconnect", ""), stopRequested: true, captureState: "ended" };
		api.startLiveMeeting.mockResolvedValueOnce(stopping);
		api.liveMeeting.mockResolvedValue(stopping);
		api.uploadLiveMeetingSegment.mockResolvedValue({ ...stopping, nextSegmentIndex: 2 });
		const { rerender, unmount } = renderHook((device) => useMeetingLive("owner", device), { initialProps: local });
		try {
			await act(async () => undefined);
			expect(local.stop).toHaveBeenCalledExactlyOnceWith("reconnect");
			expect(submitted).not.toHaveBeenCalled();
			expect(api.finalizeLiveMeeting).not.toHaveBeenCalled();
			const ended = {
				...first,
				state: "ended" as const,
				endedAt: Date.now(),
				durationMs: 5000,
				savedDurationMs: 5000,
				segments: [...first.segments, { index: 1, durationMs: 1000, byteLength: 32044 }],
			};
			rerender({ ...local, state: { ...local.state, activeId: null, recordings: [ended] } });
			await act(async () => vi.advanceTimersByTimeAsync(1500));
			expect(local.readAudio).toHaveBeenCalledExactlyOnceWith("reconnect", 1);
			expect(api.uploadLiveMeetingSegment).toHaveBeenCalledBefore(api.finalizeLiveMeeting);
			expect(api.finalizeLiveMeeting).toHaveBeenCalledExactlyOnceWith(
				"cloud-reconnect",
				expect.objectContaining({ state: "ended", segmentCount: 2 }),
				expect.any(AbortSignal),
			);
			expect(submitted).toHaveBeenCalledExactlyOnceWith("meeting-live-submitted.owner.reconnect", "1");
		} finally {
			unmount();
			vi.useRealTimers();
			for (const mock of Object.values(api)) mock.mockReset();
			submitted.mockReset();
		}
	},
);

test("a local interruption preempts a stalled upload and reports before retrying the tail", async () => {
	vi.useFakeTimers();
	const local = recorder("interruption");
	const first = local.state.recordings[0];
	if (!first) throw new Error("Missing recording");
	api.startLiveMeeting.mockResolvedValueOnce(progress("interruption", "", 0));
	api.liveMeeting.mockResolvedValue(progress("interruption", "", 0));
	api.checkpointLiveMeeting.mockResolvedValue({ ...progress("interruption", "", 0), captureState: "interrupted" });
	api.uploadLiveMeetingSegment
		.mockImplementationOnce(
			(_id, _index, _blob, signal: AbortSignal) =>
				new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
		)
		.mockResolvedValue({ ...progress("interruption", ""), captureState: "interrupted" });
	const { rerender, unmount } = renderHook((device) => useMeetingLive("owner", device), { initialProps: local });
	try {
		await act(async () => undefined);
		expect(api.uploadLiveMeetingSegment).toHaveBeenCalledOnce();
		const interrupted = { ...first, state: "interrupted" as const, endedAt: Date.now() };
		rerender({ ...local, state: { ...local.state, activeId: null, recordings: [interrupted] } });
		await act(async () => vi.advanceTimersByTimeAsync(1200));
		expect(api.checkpointLiveMeeting).toHaveBeenCalledExactlyOnceWith(
			"cloud-interruption",
			"interrupted",
			expect.any(AbortSignal),
		);
		expect(api.uploadLiveMeetingSegment).toHaveBeenCalledTimes(2);
		expect(api.finalizeLiveMeeting).not.toHaveBeenCalled();
	} finally {
		unmount();
		vi.useRealTimers();
		for (const mock of Object.values(api)) mock.mockReset();
		submitted.mockReset();
	}
});
