// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MeetingRecorderController, MeetingRecording } from "../features/meetings/index.ts";
import { useRecordingRelease } from "./use-recording-release.ts";

const { get, meetings, remove } = vi.hoisted(() => ({ get: vi.fn(), meetings: vi.fn(), remove: vi.fn() }));
vi.mock("@yonder/ui-data", () => ({ useData: () => ({ api: { meetings }, storage: { get } }) }));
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
	conversationId: local.conversationId,
	sourceState: "ended",
	startedAt: 123,
	endedAt: 2123,
	durationMs: 2000,
	uploadedDurationMs: 2000,
	status: "completed",
	audioRetained: true,
	segments: [{ index: 0, durationMs: 2000, byteLength: 2048, uploaded: true }],
};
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
	expect(meetings).toHaveBeenCalledExactlyOnceWith("chat");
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
		[{ ...cloud, status: "failed" }],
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

test("skips interrupted, backup, active, wrong owner, damaged and unsubmitted recordings", async () => {
	get.mockReturnValue(null);
	const { unmount } = renderHook(() =>
		useRecordingRelease(
			"owner",
			recorder(
				local,
				{ ...local, state: "interrupted" },
				{ ...local, state: "recording" },
				{ ...local, ownerId: "other" },
				{ ...local, error: "damaged" },
				{ ...local, backup: { meetingId: "m", sourceId: "s", firstSegmentIndex: 0, clockOffsetMs: 0 } },
			),
		),
	);
	await advance();
	expect(get).toHaveBeenCalledTimes(1);
	expect(meetings).not.toHaveBeenCalled();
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
	complete({ items: [cloud] });
	await advance();
	expect(remove).not.toHaveBeenCalled();
	unmount();
});
