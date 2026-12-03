// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { MeetingLiveCurrent, ServerEvent } from "@yonder/protocol";
import { applyServerEvent } from "@yonder/ui-data";
import { expect, test, vi } from "vitest";
import { useMeetingLiveScene } from "./meeting-live-scene.ts";

const query = new QueryClient();
const listeners = new Set<(event: ServerEvent) => void>();
const api = { currentLiveMeeting: vi.fn() };
const realtime = {
	status: "open",
	subscribe: () => () => {},
	subscribeEvents(listener: (event: ServerEvent) => void) {
		listeners.add(listener);
		return () => listeners.delete(listener);
	},
};

vi.mock("@yonder/ui-data", async (load) => ({
	...(await load<typeof import("@yonder/ui-data")>()),
	useApi: () => api,
	useDataQueryClient: () => query,
	useData: () => ({ realtime }),
}));

function state(captureState: MeetingLiveCurrent["captureState"]) {
	const event = {
		type: "meeting.live.state",
		eventId: captureState,
		at: "now",
		meetingId: "remote",
		captureState,
		pausedBy: null,
		endedBy: null,
	} as const;
	applyServerEvent(query, event);
	for (const listener of listeners) listener(event);
}

test("a different device starting a recording replaces a cached empty scene without waiting for the poll", async () => {
	const remote: MeetingLiveCurrent = {
		meetingId: "remote",
		conversationId: "chat",
		title: "Recording",
		startedAtMs: 1,
		captureState: "recording",
		pausedBy: null,
		endedBy: null,
		sources: [],
		photos: [],
		clips: [],
		transcript: "",
	};
	api.currentLiveMeeting.mockResolvedValueOnce({ live: null }).mockResolvedValueOnce({ live: remote });
	const { result, unmount } = renderHook(() => useMeetingLiveScene("owner"));
	try {
		await act(async () => undefined);
		expect(result.current).toBeNull();
		await act(async () => state("recording"));
		expect(api.currentLiveMeeting).toHaveBeenCalledTimes(2);
		expect(result.current).toMatchObject({ meetingId: "remote", captureState: "recording" });
		await act(async () => state("ended"));
		expect(api.currentLiveMeeting).toHaveBeenCalledTimes(2);
		expect(result.current).toBeNull();
	} finally {
		unmount();
		query.clear();
		api.currentLiveMeeting.mockReset();
	}
});
