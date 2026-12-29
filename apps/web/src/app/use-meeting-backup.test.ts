// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { ApiError } from "@yonder/api-client";
import { expect, test, vi } from "vitest";
import type { MeetingRecorderController } from "../features/meetings/index.ts";
import { useMeetingBackup } from "./use-meeting-backup.ts";

type State = { type: "meeting.live.state"; meetingId: string; captureState: string };
const listeners = new Set<(event: State) => void>();
const liveMeeting = vi.fn(() => new Promise<never>(() => {}));
const realtime = {
	subscribeEvents(listener: (event: State) => void) {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	},
};
vi.mock("@yonder/ui-data", () => ({
	useData: () => ({ realtime, api: { liveMeeting }, storage: { get: () => null } }),
}));
vi.mock("../features/shared/notice.tsx", () => ({ useAppNotice: () => vi.fn() }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: String }) }));
function emit(meetingId: string, captureState = "ended") {
	for (const listener of listeners) listener({ type: "meeting.live.state", meetingId, captureState });
}
test("a matching end stops backup even during an outstanding cursor request, scoped to the active owner and meeting", () => {
	const stop = vi.fn(() => new Promise<boolean>(() => {}));
	const { rerender, unmount } = renderHook(
		({ owner, id }) => {
			const recorder = {
				ready: true,
				stop,
				state: {
					activeId: id,
					recordings: [{ ownerId: "owner", id, state: "recording", segments: [], backup: { meetingId: id } }],
				},
			} as unknown as MeetingRecorderController;
			return useMeetingBackup(owner, recorder, false);
		},
		{ initialProps: { owner: "owner", id: "A" } },
	);
	try {
		expect(liveMeeting).toHaveBeenCalledOnce();
		emit("other");
		emit("A", "recording");
		expect(stop).not.toHaveBeenCalled();
		emit("A");
		emit("A");
		expect(stop.mock.calls).toEqual([["A"]]);
		rerender({ owner: "owner", id: "B" });
		emit("A");
		emit("B");
		expect(stop.mock.calls).toEqual([["A"], ["B"]]);
		rerender({ owner: "other", id: "C" });
		emit("C");
		expect(stop).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
	}
	expect(listeners.size).toBe(0);
});

test("the backup stays local while storage is full and resumes on its next tick", async () => {
	vi.useFakeTimers();
	liveMeeting
		.mockClear()
		.mockRejectedValueOnce(
			new ApiError({ status: 413, code: "upload_invalid", message: "full", details: { reason: "storage_limit" } }),
		);
	const wait = vi.fn<(signal: AbortSignal, resume: () => void) => void>();
	const recorder = {
		ready: true,
		stop: vi.fn(),
		state: {
			activeId: "abc",
			recordings: [{ id: "abc", ownerId: "owner", state: "recording", segments: [], backup: { meetingId: "abc" } }],
		},
	} as unknown as MeetingRecorderController;
	const { unmount } = renderHook(() => useMeetingBackup("owner", recorder, false, wait));
	try {
		await act(async () => vi.advanceTimersByTimeAsync(20000));
		expect(liveMeeting).toHaveBeenCalledOnce();
		expect(recorder.stop).not.toHaveBeenCalled();
		wait.mock.calls[0]?.[1]();
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(liveMeeting).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});
