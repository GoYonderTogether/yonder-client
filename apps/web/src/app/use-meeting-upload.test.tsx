// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
	MEETING_RESUME_WINDOW_MS,
	type MeetingRecorderController,
	type MeetingRecording,
} from "../features/meetings/index.ts";
import { useMeetingUpload } from "./use-meeting-upload.ts";

const { upload } = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("../lib/upload-meeting-audio.ts", () => ({ uploadMeetingAudio: upload }));
vi.mock("../lib/keychain.ts", () => ({ isTauri: () => false }));
vi.mock("@yonder/ui-data", () => ({
	keys: { items: { all: () => ["items"] } },
	useData: () => ({ client: {}, api: {}, storage: { get: () => null, set: vi.fn() } }),
	useDataQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
afterEach(() => vi.clearAllMocks());

function recording(id: string, patch: Partial<MeetingRecording>): MeetingRecording {
	return {
		id,
		ownerId: "person",
		title: id,
		conversationId: "conversation",
		state: "ended",
		startedAt: 0,
		endedAt: Date.now(),
		durationMs: 4000,
		savedDurationMs: 4000,
		sampleRate: 16000,
		channels: 1,
		segments: [{ index: 0, durationMs: 4000, byteLength: 10 }],
		error: null,
		...patch,
	};
}

function recorder(recordings: MeetingRecording[]): MeetingRecorderController {
	return {
		state: { supported: true, activeId: null, recordings },
		ready: true,
		busy: false,
		start: vi.fn(),
		stop: vi.fn(),
		reload: vi.fn(),
		readAudio: vi.fn(),
	};
}

test("notes start for a finished recording and for an interruption whose window has closed, not before", async () => {
	const now = Date.now();
	upload.mockResolvedValue({});
	renderHook(() =>
		useMeetingUpload(
			"person",
			recorder([
				recording("finished", {}),
				recording("fresh-cut", { state: "interrupted", endedAt: now - 60_000, error: "page_closed" }),
				recording("old-cut", {
					state: "interrupted",
					endedAt: now - MEETING_RESUME_WINDOW_MS - 1000,
					error: "page_closed",
				}),
				recording("damaged-cut", { state: "interrupted", endedAt: now - 1000, error: "audio_storage_failed" }),
			]),
		),
	);
	await waitFor(() => expect(upload).toHaveBeenCalledTimes(3));
	const sent = upload.mock.calls.map(([, item]) => (item as MeetingRecording).id).sort();
	expect(sent).toEqual(["damaged-cut", "finished", "old-cut"]);
});

test("a stable recorder snapshot wakes on resume expiry and retries a failed upload without a rerender", async () => {
	vi.useFakeTimers();
	const capture = recorder([
		recording("cut", { state: "interrupted", endedAt: Date.now() - MEETING_RESUME_WINDOW_MS + 1000 }),
	]);
	upload.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({});
	const { unmount } = renderHook(() => useMeetingUpload("person", capture));
	try {
		await act(async () => vi.advanceTimersByTimeAsync(999));
		expect(upload).not.toHaveBeenCalled();
		await act(async () => vi.advanceTimersByTimeAsync(1));
		expect(upload).toHaveBeenCalledTimes(1);
		await act(async () => vi.advanceTimersByTimeAsync(30_000));
		expect(upload).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test.each(["person", "next"])("a pending upload replays the newest snapshot once for owner %s", async (owner) => {
	let finish!: () => void;
	upload
		.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				}),
		)
		.mockResolvedValue({});
	const first = recording("a", {});
	const next = recording("b", { ownerId: owner });
	const { rerender, unmount } = renderHook(({ user, items }) => useMeetingUpload(user, recorder(items)), {
		initialProps: { user: "person", items: [first] },
	});
	try {
		rerender({ user: owner, items: [first, next] });
		rerender({ user: owner, items: [first, next] });
		expect(upload).toHaveBeenCalledTimes(1);
		await act(async () => finish());
		expect(upload.mock.calls.map(([, item]) => [item.ownerId, item.id])).toEqual([
			["person", "a"],
			[owner, "b"],
		]);
	} finally {
		unmount();
	}
});
