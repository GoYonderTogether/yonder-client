// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { MeetingLiveCurrent, ServerEvent } from "@yonder/protocol";
import { applyServerEvent } from "@yonder/ui-data";
import { afterEach, expect, test, vi } from "vitest";
import { uploadLiveClip, useMeetingLiveScene, useScenePhotos } from "./meeting-live-scene.ts";

const query = new QueryClient();
const listeners = new Set<(event: ServerEvent) => void>();
const api = { currentLiveMeeting: vi.fn(), meetingPhoto: vi.fn() };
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

function state(captureState: MeetingLiveCurrent["captureState"], meetingId = "remote", captureConfirmedAt?: number) {
	const event = {
		type: "meeting.live.state",
		eventId: captureState,
		at: new Date(captureConfirmedAt ?? Date.now()).toISOString(),
		...(captureConfirmedAt === undefined ? {} : { captureConfirmedAt, captureInterrupted: captureState === "paused" }),
		meetingId,
		captureState,
		pausedBy: null,
		endedBy: null,
	} as const;
	applyServerEvent(query, event);
	for (const listener of listeners) listener(event);
}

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
afterEach(() => {
	query.clear();
	api.currentLiveMeeting.mockReset();
	realtime.status = "open";
	vi.restoreAllMocks();
});

test("a different device starting a recording replaces a cached empty scene without waiting for the poll", async () => {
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

test("returning to the app reconciles a missed end even with an open socket", async () => {
	vi.spyOn(document, "hasFocus").mockReturnValue(true);
	api.currentLiveMeeting.mockResolvedValueOnce({ live: remote }).mockResolvedValue({ live: null });
	const { result } = renderHook(() => useMeetingLiveScene("owner"));
	await act(async () => undefined);
	expect(result.current?.meetingId).toBe("remote");
	await act(async () => {
		window.dispatchEvent(new Event("yonder-foreground"));
	});
	expect(result.current).toBeNull();
});

test("reconnect cannot restore an ended scene and the next recording still opens", async () => {
	const next = { ...remote, meetingId: "new", startedAtMs: 2 };
	api.currentLiveMeeting.mockResolvedValue({ live: remote });
	const { result, rerender } = renderHook(() => useMeetingLiveScene("owner"));
	await act(async () => undefined);
	await act(async () => state("ended"));
	expect(result.current).toBeNull();
	realtime.status = "closed";
	await act(async () => rerender());
	realtime.status = "open";
	await act(async () => rerender());
	expect(result.current).toBeNull();
	api.currentLiveMeeting.mockResolvedValue({ live: next });
	await act(async () => state("recording", "new"));
	await act(async () => state("ended"));
	expect(result.current?.meetingId).toBe("new");
});

test("an older response cannot restore the scene after foreground reconciliation", async () => {
	vi.spyOn(document, "hasFocus").mockReturnValue(true);
	let resolve!: (value: { live: MeetingLiveCurrent }) => void;
	api.currentLiveMeeting
		.mockReturnValueOnce(
			new Promise((done) => {
				resolve = done;
			}),
		)
		.mockResolvedValue({ live: null });
	const { result } = renderHook(() => useMeetingLiveScene("owner"));
	await act(async () => {
		document.dispatchEvent(new Event("visibilitychange"));
	});
	await act(async () => resolve({ live: remote }));
	expect(result.current).toBeNull();
});

test("a late empty response and a previous recording's end cannot clear the new scene", async () => {
	let resolve!: (value: { live: null }) => void;
	const next = { ...remote, meetingId: "new", startedAtMs: 2 };
	api.currentLiveMeeting
		.mockReturnValueOnce(
			new Promise((done) => {
				resolve = done;
			}),
		)
		.mockResolvedValue({ live: next });
	const { result } = renderHook(() => useMeetingLiveScene("owner"));
	await act(async () => state("recording", "new"));
	expect(result.current?.meetingId).toBe("new");
	await act(async () => resolve({ live: null }));
	await act(async () => state("ended", "remote"));
	expect(result.current?.meetingId).toBe("new");
	await act(async () => state("ended", "new"));
	expect(result.current).toBeNull();
});

test("a late start from a finished recording cannot trigger a lookup that hides the next one", async () => {
	const next = { ...remote, meetingId: "new", startedAtMs: 2 };
	api.currentLiveMeeting
		.mockResolvedValueOnce({ live: remote })
		.mockResolvedValueOnce({ live: next })
		.mockResolvedValue({ live: null });
	const { result } = renderHook(() => useMeetingLiveScene("owner"));
	await act(async () => undefined);
	await act(async () => state("ended"));
	await act(async () => state("recording", "new"));
	await act(async () => state("recording", "remote"));
	expect(result.current?.meetingId).toBe("new");
	expect(api.currentLiveMeeting).toHaveBeenCalledTimes(2);
});

test("a reconnect fetches current state after an end was lost while offline", async () => {
	api.currentLiveMeeting
		.mockResolvedValueOnce({ live: remote })
		.mockRejectedValueOnce(new Error("offline"))
		.mockResolvedValueOnce({ live: null });
	const { result, rerender } = renderHook(() => useMeetingLiveScene("owner"));
	await act(async () => undefined);
	realtime.status = "closed";
	await act(async () => rerender());
	expect(result.current?.meetingId).toBe("remote");
	realtime.status = "open";
	await act(async () => rerender());
	expect(result.current).toBeNull();
});

test("foreground signals coalesce without waiting for a stalled lookup on the next return", async () => {
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	let finish!: (value: { live: MeetingLiveCurrent }) => void;
	api.currentLiveMeeting
		.mockResolvedValueOnce({ live: remote })
		.mockReturnValueOnce(
			new Promise((resolve) => {
				finish = resolve;
			}),
		)
		.mockResolvedValue({ live: null });
	const { result } = renderHook(() => useMeetingLiveScene("owner"));
	await act(async () => undefined);
	await act(async () => {
		document.dispatchEvent(new Event("visibilitychange"));
		window.dispatchEvent(new Event("focus"));
		window.dispatchEvent(new Event("yonder-foreground"));
	});
	expect(api.currentLiveMeeting).toHaveBeenCalledTimes(2);
	expect(result.current?.meetingId).toBe("remote");
	focus.mockReturnValue(false);
	window.dispatchEvent(new Event("blur"));
	focus.mockReturnValue(true);
	await act(async () => {
		window.dispatchEvent(new Event("focus"));
	});
	expect(api.currentLiveMeeting).toHaveBeenCalledTimes(3);
	expect(result.current).toBeNull();
	await act(async () => finish({ live: remote }));
	expect(result.current).toBeNull();
});

test("network recovery finds a missed start even when the socket never closed", async () => {
	api.currentLiveMeeting.mockResolvedValueOnce({ live: null }).mockResolvedValue({ live: remote });
	const { result } = renderHook(() => useMeetingLiveScene("owner"));
	await act(async () => undefined);
	expect(result.current).toBeNull();
	await act(async () => {
		window.dispatchEvent(new Event("online"));
	});
	expect(result.current?.meetingId).toBe("remote");
});

test("a slow current request still completes when it outlasts the disconnected polling interval", async () => {
	vi.useFakeTimers();
	try {
		realtime.status = "closed";
		api.currentLiveMeeting.mockImplementation(
			() => new Promise((resolve) => setTimeout(() => resolve({ live: remote }), 3000)),
		);
		const { result, unmount } = renderHook(() => useMeetingLiveScene("owner"));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(3100);
		});
		expect(result.current?.meetingId).toBe("remote");
		expect(api.currentLiveMeeting).toHaveBeenCalledTimes(1);
		unmount();
	} finally {
		vi.useRealTimers();
	}
});

test("an explicit start check cannot be overwritten by an earlier empty response or a previous account", async () => {
	let finish!: (value: { live: null }) => void;
	const check = { current: null as (() => Promise<void>) | null };
	api.currentLiveMeeting
		.mockReturnValueOnce(
			new Promise((resolve) => {
				finish = resolve;
			}),
		)
		.mockResolvedValueOnce({ live: remote })
		.mockRejectedValue(new Error("offline"));
	const { result, rerender } = renderHook((account: string) => useMeetingLiveScene(account, check), {
		initialProps: "owner",
	});
	await act(async () => {
		await check.current?.();
	});
	await act(async () => finish({ live: null }));
	expect(result.current?.meetingId).toBe("remote");
	await act(async () => rerender("second"));
	expect(result.current).toBeNull();
});

test("a capture interruption arriving during an explicit lookup wins over a stale recording response", async () => {
	let finish!: (value: { live: MeetingLiveCurrent }) => void;
	const check = { current: null as (() => Promise<void>) | null };
	api.currentLiveMeeting.mockResolvedValueOnce({ live: remote }).mockReturnValueOnce(
		new Promise((resolve) => {
			finish = resolve;
		}),
	);
	const { result } = renderHook(() => useMeetingLiveScene("owner", check));
	await act(async () => undefined);
	const checking = check.current?.();
	await act(async () => state("paused", "remote", 500));
	await act(async () => {
		finish({ live: { ...remote, captureConfirmedAt: 100, serverAtMs: 150, captureInterrupted: false } });
		await checking;
	});
	expect(result.current).toMatchObject({
		captureState: "paused",
		captureInterrupted: true,
		captureConfirmedAt: 500,
		serverAtMs: 500,
	});
	await act(async () => state("recording", "remote", 600));
	expect(result.current).toMatchObject({
		captureState: "recording",
		captureInterrupted: false,
		captureConfirmedAt: 600,
		serverAtMs: 600,
	});
});

test("open remote notes follow draft updates without polling an empty or ended scene", async () => {
	vi.useFakeTimers();
	const draft = (throughMs: number) => ({
		live: { ...remote, liveSummary: { title: "Draft", body: "Notes", throughMs } },
	});
	api.currentLiveMeeting
		.mockResolvedValueOnce({ live: null })
		.mockResolvedValueOnce(draft(1))
		.mockResolvedValueOnce(draft(2))
		.mockResolvedValue(draft(1));
	const { result, unmount } = renderHook(() => useMeetingLiveScene("owner", undefined, true));
	try {
		await act(async () => vi.advanceTimersByTimeAsync(61_000).then(() => undefined));
		expect(api.currentLiveMeeting).toHaveBeenCalledTimes(1);
		await act(async () => state("recording"));
		expect(result.current?.liveSummary?.throughMs).toBe(1);
		await act(async () => vi.advanceTimersByTimeAsync(5000).then(() => undefined));
		expect(result.current?.liveSummary?.throughMs).toBe(2);
		await act(async () => vi.advanceTimersByTimeAsync(5000).then(() => undefined));
		expect(result.current?.liveSummary?.throughMs).toBe(2);
		await act(async () => state("ended"));
		await act(async () => vi.advanceTimersByTimeAsync(61_000).then(() => undefined));
		expect(api.currentLiveMeeting).toHaveBeenCalledTimes(4);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("a slow draft refresh keeps a new microphone and transcript received in the meantime", async () => {
	let finish!: (value: { live: MeetingLiveCurrent }) => void;
	api.currentLiveMeeting.mockResolvedValueOnce({ live: remote }).mockReturnValueOnce(
		new Promise((resolve) => {
			finish = resolve;
		}),
	);
	const { result } = renderHook(() => useMeetingLiveScene("owner", undefined, true));
	await act(async () => undefined);
	const sources: MeetingLiveCurrent["sources"] = [
		{
			id: "mic",
			deviceId: "desktop",
			deviceName: "Computer",
			role: "primary_audio",
			joinedAt: 1,
			leftAt: null,
			clockOffsetMs: 0,
		},
	];
	await act(async () => {
		window.dispatchEvent(new Event("online"));
		applyServerEvent(query, { type: "meeting.live.source", eventId: "one", at: "now", meetingId: "remote", sources });
		applyServerEvent(query, {
			type: "meeting.live.item",
			eventId: "two",
			at: "now",
			meetingId: "remote",
			item: { kind: "transcript", captionId: "latest-id", sourceId: "mic", startMs: 3, endMs: 5, text: "latest" },
		});
		finish({ live: { ...remote, liveSummary: { title: "Notes", body: "draft", throughMs: 2 } } });
	});
	expect(result.current?.sources).toEqual(sources);
	expect(result.current?.transcript).toContain("latest");
	expect(result.current?.recentCaptionIds).toEqual(["latest-id"]);
	expect(result.current?.liveSummary?.throughMs).toBe(2);
});

test("an authenticated photo read survives scene refresh and a lost response without leaking to the next recording", async () => {
	vi.useFakeTimers();
	const photo = { id: "one", sourceId: "camera", serverAtMs: 12, byteLength: 4 };
	const bytes = new Blob(["jpeg"], { type: "image/jpeg" });
	const fetch = vi.fn().mockRejectedValue(new Error("native relative URL"));
	vi.stubGlobal("fetch", fetch);
	let finish!: (blob: Blob) => void;
	const pending = new Promise<Blob>((resolve) => {
		finish = resolve;
	});
	api.meetingPhoto.mockRejectedValueOnce(new TypeError("offline")).mockReturnValueOnce(pending);
	const { result, rerender, unmount } = renderHook((id) => useScenePhotos(id, [{ ...photo }]), {
		initialProps: "remote",
	});
	try {
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1500);
		});
		rerender("remote");
		await act(async () => finish(bytes));
		expect(fetch).not.toHaveBeenCalled();
		expect(api.meetingPhoto).toHaveBeenCalledTimes(2);
		expect(api.meetingPhoto).toHaveBeenLastCalledWith("remote", "one", expect.any(AbortSignal));
		expect(result.current.get("one")).toBe(bytes);
		rerender("different");
		expect(result.current.has("one")).toBe(false);
	} finally {
		unmount();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	}
});

test("a lost video PUT and a lost commit reply reuse the signed object and clip id", async () => {
	vi.useFakeTimers();
	const put = vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue({ ok: true });
	vi.stubGlobal("fetch", put);
	const saved = { id: "clip" };
	const transport = {
		signLiveMeetingClip: vi.fn().mockResolvedValue({
			uploadUrl: "https://test.invalid/clip",
			clipId: "clip",
			headers: { "content-type": "video/mp4" },
		}),
		commitLiveMeetingClip: vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue(saved),
	};
	try {
		const done = uploadLiveClip({
			api: transport as unknown as Parameters<typeof uploadLiveClip>[0]["api"],
			blob: new Blob(["clip"]),
			contentType: 'video/mp4; codecs="avc1"',
			meetingId: "remote",
			sourceId: "camera",
			serverAtMs: 12,
			durationMs: 20,
		});
		const assertion = expect(done).resolves.toEqual(saved);
		await vi.advanceTimersByTimeAsync(5000);
		await assertion;
		expect(transport.signLiveMeetingClip).toHaveBeenCalledTimes(1);
		expect(transport.signLiveMeetingClip.mock.calls[0]?.[1]).toEqual({ sourceId: "camera", contentType: "video/mp4" });
		expect(put).toHaveBeenCalledTimes(2);
		expect(transport.commitLiveMeetingClip).toHaveBeenCalledTimes(2);
		expect(transport.commitLiveMeetingClip.mock.calls[1]?.slice(0, 3)).toEqual(
			transport.commitLiveMeetingClip.mock.calls[0]?.slice(0, 3),
		);
	} finally {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	}
});
