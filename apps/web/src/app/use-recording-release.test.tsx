// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { MeetingReceipt } from "@yonder/api-client";
import type { MeetingRecord } from "@yonder/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MeetingRecorderController, MeetingRecording } from "../features/meetings/index.ts";
import { useRecordingRelease } from "./use-recording-release.ts";

const { get, meetings, remove } = vi.hoisted(() => ({ get: vi.fn(), meetings: vi.fn(), remove: vi.fn() }));
vi.mock("@yonder/ui-data", () => ({ useData: () => ({ api: { meetingReceipts: meetings }, storage: { get } }) }));
vi.mock("../lib/meeting-recorder.ts", () => ({ removeLocalMeetingRecording: remove }));

const local: MeetingRecording = {
	id: "first",
	ownerId: "owner",
	title: "Audio",
	conversationId: "chat",
	transportMode: "live",
	state: "ended",
	startedAt: 123,
	endedAt: 2123,
	durationMs: 2000,
	savedDurationMs: 2000,
	sampleRate: 16000,
	channels: 1,
	error: null,
	segments: [{ index: 0, durationMs: 2000, byteLength: 64044 }],
};
const cloud = {
	id: "meeting",
	clientRecordingId: local.id,
	conversationId: "chat",
	sourceState: "ended",
	startedAt: 123,
	endedAt: 2123,
	durationMs: 2000,
	uploadedDurationMs: 2000,
	status: "completed",
	audioRetained: true,
	segments: [{ index: 0, durationMs: 2000, byteLength: 2048, uploaded: true }],
} satisfies MeetingReceipt;
function recorder(...recordings: MeetingRecording[]) {
	return { ready: true, state: { supported: true, activeId: null, recordings } } as MeetingRecorderController;
}
beforeEach(() => {
	vi.useFakeTimers();
	get.mockReturnValue("1");
	meetings.mockResolvedValue({ items: [cloud] });
	remove.mockResolvedValue(true);
});
afterEach(() => {
	vi.useRealTimers();
	vi.resetAllMocks();
});
async function advance(ms = 1000) {
	await act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});
}

test("upgrade checks one fresh receipt per conversation and releases only confirmed ended audio", async () => {
	meetings.mockResolvedValue({ items: [cloud, { ...cloud, id: "other", clientRecordingId: "second" }] });
	const { rerender, unmount } = renderHook(() =>
		useRecordingRelease("owner", recorder(local, { ...local, id: "second" })),
	);
	await advance();
	expect(meetings).toHaveBeenCalledExactlyOnceWith("chat", ["first", "second"], expect.any(AbortSignal), "release");
	expect(get).toHaveBeenCalledWith("meeting-live-submitted.owner.first");
	expect(remove.mock.calls).toEqual([
		["owner", "first"],
		["owner", "second"],
	]);
	rerender();
	await advance(600_000);
	expect(meetings).toHaveBeenCalledTimes(1);
	unmount();
});

test.each(
	[
		[],
		[cloud, cloud],
		[cloud, { ...cloud, clientRecordingId: "also-first" }],
		[{ ...cloud, status: "failed" }],
		[{ ...cloud, mediaRetention: "temporary" }],
		[{ ...cloud, mediaRetention: "expired" }],
		[{ ...cloud, audioRetained: false }],
		[{ ...cloud, audioRetained: undefined }],
		[{ ...cloud, startedAt: 124 }],
		[{ ...cloud, endedAt: 2124 }],
		[{ ...cloud, sourceState: "interrupted" }],
		[{ ...cloud, conversationId: "other" }],
		[{ ...cloud, clientRecordingId: "else" }],
		[{ ...cloud, uploadedDurationMs: 1500 }],
		[{ ...cloud, segments: [] }],
		[{ ...cloud, segments: [{ ...cloud.segments[0], uploaded: false }] }],
		[{ ...cloud, segments: [{ ...cloud.segments[0], index: 1 }] }],
		[{ ...cloud, segments: [{ ...cloud.segments[0], durationMs: 1999 }] }],
		[{ ...cloud, segments: [{ ...cloud.segments[0], byteLength: 0 }] }],
	].map((items) => ({ items })),
)("keeps audio when remote evidence is missing or inconsistent %#", async ({ items }) => {
	meetings.mockResolvedValue({ items });
	const { unmount } = renderHook(() => useRecordingRelease("owner", recorder(local)));
	await advance();
	expect(remove).not.toHaveBeenCalled();
	unmount();
});

test("a completed, uploaded prefix cannot release even a one-millisecond local tail", async () => {
	const tail = { index: 1, durationMs: 1, byteLength: 76 };
	const timing = { durationMs: 2001, endedAt: 2124 };
	const audio = { ...local, ...timing, savedDurationMs: 2001, segments: [...local.segments, tail] };
	const complete = {
		...cloud,
		...timing,
		uploadedDurationMs: 2001,
		segments: [...cloud.segments, { ...tail, uploaded: true }],
	} satisfies MeetingReceipt;
	// Even matching aggregate counters cannot stand in for the last segment.
	meetings
		.mockResolvedValueOnce({ items: [{ ...cloud, endedAt: audio.endedAt }] })
		.mockResolvedValueOnce({ items: [{ ...complete, segments: cloud.segments }] })
		.mockResolvedValue({ items: [complete] });
	const { unmount } = renderHook(() => useRecordingRelease("owner", recorder(audio)));
	await advance();
	expect(get).toHaveBeenCalledWith("meeting-live-submitted.owner.first");
	expect(remove).not.toHaveBeenCalled();
	window.dispatchEvent(new Event("online"));
	await advance();
	expect(meetings).toHaveBeenCalledTimes(2);
	expect(remove).not.toHaveBeenCalled();
	for (let count = 0; count < 2; count++) {
		window.dispatchEvent(new Event("online"));
		await advance();
	}
	expect(meetings).toHaveBeenCalledTimes(3);
	expect(remove).toHaveBeenCalledExactlyOnceWith("owner", audio.id);
	unmount();
});

test("skips interrupted, backup, active, wrong owner, damaged and unsubmitted recordings", async () => {
	get.mockReturnValue(null);
	const { unmount } = renderHook(() =>
		useRecordingRelease(
			"owner",
			recorder(
				local,
				{ ...local, id: "cut", state: "interrupted" },
				{ ...local, id: "active", state: "recording" },
				{ ...local, id: "foreign", ownerId: "other" },
				{ ...local, id: "broken", error: "damaged" },
				{ ...local, id: "backup", backup: { meetingId: "m", sourceId: "s", firstSegmentIndex: 0, clockOffsetMs: 0 } },
			),
		),
	);
	await advance();
	expect(get).toHaveBeenCalledTimes(1);
	expect(meetings).not.toHaveBeenCalled();
	unmount();
});

test("an omitted receipt stays local until a later online check returns fresh proof", async () => {
	meetings.mockResolvedValueOnce({ items: [] }).mockRejectedValueOnce(new Error("offline"));
	const { unmount } = renderHook(() => useRecordingRelease("owner", recorder(local)));
	await advance(600_000);
	expect(meetings).toHaveBeenCalledTimes(1);
	window.dispatchEvent(new Event("online"));
	await advance();
	expect(remove).not.toHaveBeenCalled();
	await advance(30_000);
	expect(meetings).toHaveBeenCalledTimes(3);
	expect(remove).toHaveBeenCalledExactlyOnceWith("owner", local.id);
	unmount();
});

test("a new submission can finish processing later, partial release retries with a new receipt", async () => {
	get.mockReturnValue(null);
	const { result, unmount } = renderHook(() => useRecordingRelease("owner", recorder(local)));
	await advance();
	get.mockReturnValue("1");
	meetings.mockResolvedValueOnce({ items: [{ ...cloud, status: "queued" }] });
	remove.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("busy"));
	result.current();
	await advance();
	expect(remove).not.toHaveBeenCalled();
	await advance(30_000 + 120_000 + 600_000);
	expect(meetings).toHaveBeenCalledTimes(4);
	expect(remove).toHaveBeenCalledTimes(3);
	unmount();
});
test("a late receipt cannot release audio after switching accounts", async () => {
	let complete!: (value: unknown) => void;
	const pending = new Promise((resolve) => {
		complete = resolve;
	});
	meetings.mockReturnValue(pending);
	const { rerender, unmount } = renderHook((owner: string) => useRecordingRelease(owner, recorder(local)), {
		initialProps: "owner",
	});
	await advance();
	rerender("other");
	expect(meetings.mock.calls[0]?.[2].aborted).toBe(true);
	complete({ items: [cloud] });
	await advance();
	expect(remove).not.toHaveBeenCalled();
	unmount();
});

const recording = (index: number) => ({ ...local, id: `clip-${index}` });
const receipt = (id: string) => ({ ...cloud, id: `meeting-${id}`, clientRecordingId: id });

test("switching owners during a removal stops both the current batch and the next request", async () => {
	const capture = recorder(...Array.from({ length: 25 }, (_, i) => recording(i)));
	meetings.mockImplementation(async (_chat: string, ids: string[]) => ({ items: ids.map(receipt) }));
	let finish!: (ok: boolean) => void;
	remove.mockReturnValueOnce(
		new Promise<boolean>((resolve) => {
			finish = resolve;
		}),
	);
	const { rerender, unmount } = renderHook((owner: string) => useRecordingRelease(owner, capture), {
		initialProps: "owner",
	});
	await advance();
	expect(remove).toHaveBeenCalledExactlyOnceWith("owner", "clip-0");
	rerender("other");
	finish(true);
	await advance();
	expect(remove).toHaveBeenCalledTimes(1);
	expect(meetings).toHaveBeenCalledTimes(1);
	unmount();
});

test("checks the oldest of 101 recordings in bounded batches, retrying only unreleased IDs on reconnect", async () => {
	const recordings = Array.from({ length: 101 }, (_, i) => recording(i));
	meetings.mockImplementation(async (_chat: string, ids: string[]) => ({ items: ids.map(receipt) }));
	remove.mockResolvedValueOnce(false);
	const { unmount } = renderHook(() => useRecordingRelease("owner", recorder(...recordings)));
	await advance();
	expect(meetings.mock.calls.map(([, ids]) => ids.length)).toEqual([24, 24, 24, 24, 5]);
	expect(meetings.mock.calls.flatMap(([, ids]) => ids)).toEqual(recordings.map((r) => r.id));
	expect(remove).toHaveBeenCalledTimes(101);
	expect(remove).toHaveBeenCalledWith("owner", "clip-100");
	window.dispatchEvent(new Event("online"));
	window.dispatchEvent(new Event("online"));
	await advance();
	expect(meetings).toHaveBeenCalledTimes(6);
	expect(meetings.mock.calls.at(-1)?.[1]).toEqual(["clip-0"]);
	expect(remove).toHaveBeenCalledTimes(102);
	await advance(120_000);
	expect(meetings).toHaveBeenCalledTimes(6);
	unmount();
});

test("an old unfiltered server is read once, keeping missing, ambiguous and incomplete recordings", async () => {
	const all = Array.from({ length: 101 }, (_, i) => recording(i));
	const legacy = (id: string): MeetingRecord => ({
		...receipt(id),
		title: "Recording",
		summary: null,
		batches: [],
		transcript: "Text",
		progress: { completedBatches: 1, totalBatches: 1, percent: 100 },
		summaryRunId: null,
		resultMessageId: null,
		failedStage: null,
		errorCode: null,
	});
	const items = all.slice(1).map((item) => legacy(item.id));
	items[1] = legacy("clip-3");
	items[3] = { ...legacy("clip-4"), segments: [] };
	meetings.mockResolvedValue({ items });
	const { unmount } = renderHook(() => useRecordingRelease("owner", recorder(...all)));
	await advance();
	expect(meetings).toHaveBeenCalledTimes(1);
	expect(remove).toHaveBeenCalledTimes(97);
	for (const id of ["clip-0", "clip-2", "clip-3", "clip-4"]) expect(remove).not.toHaveBeenCalledWith("owner", id);
	expect(remove).toHaveBeenCalledWith("owner", "clip-100");
	unmount();
});

test.each(["active", "damaged", "unsubmitted", "changed"])(
	"keeps a recording that became %s while checking a receipt",
	async (reason) => {
		let resolve!: (value: unknown) => void;
		meetings.mockReturnValue(
			new Promise((done) => {
				resolve = done;
			}),
		);
		const { rerender, unmount } = renderHook(
			(state: MeetingRecorderController) => useRecordingRelease("owner", state),
			{ initialProps: recorder(local) },
		);
		await advance();
		const updated = recorder({
			...local,
			...(reason === "damaged" ? { error: "damaged" } : reason === "changed" ? { durationMs: 2500 } : {}),
		});
		if (reason === "active") updated.state.activeId = "new-recording";
		if (reason === "unsubmitted") get.mockReturnValue(null);
		rerender(updated);
		resolve({ items: [cloud] });
		await advance();
		expect(remove).not.toHaveBeenCalled();
		unmount();
	},
);

test("a native submission must still refer to the same remote meeting at release time", async () => {
	get.mockReturnValue(null);
	const legacy = { ...local };
	delete legacy.transportMode;
	const { result, unmount } = renderHook(() => useRecordingRelease("owner", recorder(legacy)));
	const job = {
		recordingId: local.id,
		conversationId: "chat",
		meetingId: "unrelated",
		state: "submitted",
		errorCode: null,
	} as const;
	result.current([job]);
	await advance();
	expect(remove).not.toHaveBeenCalled();
	result.current([{ ...job, meetingId: cloud.id }]);
	await advance();
	expect(remove).toHaveBeenCalledExactlyOnceWith("owner", local.id);
	unmount();
});

test("invalid and duplicated local IDs cannot block valid recordings or release either conflicting copy", async () => {
	const { unmount } = renderHook(() =>
		useRecordingRelease("owner", recorder({ ...local, id: "contains/slash" }, recording(2), recording(2), local)),
	);
	await advance();
	expect(meetings).toHaveBeenCalledExactlyOnceWith("chat", [local.id], expect.any(AbortSignal), "release");
	expect(remove).toHaveBeenCalledExactlyOnceWith("owner", local.id);
	unmount();
});
