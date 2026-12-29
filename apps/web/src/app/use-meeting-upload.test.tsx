// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
	MEETING_RESUME_WINDOW_MS,
	type MeetingRecorderController,
	type MeetingRecording,
} from "../features/meetings/index.ts";
import { useMeetingUpload } from "./use-meeting-upload.ts";

const { upload, invoke, client, query, native, storage } = vi.hoisted(() => ({
	upload: vi.fn(),
	storage: { get: vi.fn(() => null), set: vi.fn() },
	invoke: vi.fn(),
	client: { accessToken: "initial", refreshSession: vi.fn(), captureSession: vi.fn(() => () => {}) },
	query: { invalidateQueries: vi.fn() },
	native: { desktop: false },
}));
vi.mock("../lib/upload-meeting-audio.ts", () => ({ uploadMeetingAudio: upload }));
vi.mock("../lib/keychain.ts", () => ({ isTauri: () => native.desktop }));
vi.mock("../lib/meeting-recorder.ts", () => ({ invokeMeetingRecorder: invoke }));
vi.mock("@yonder/ui-data", () => ({
	keys: { items: { all: () => ["items"] } },
	useData: () => ({ client, api: {}, storage }),
	useDataQueryClient: () => query,
}));
afterEach(() => {
	native.desktop = false;
	client.accessToken = "initial";
	client.refreshSession.mockReset();
	invoke.mockReset();
	vi.clearAllMocks();
});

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

test("an empty desktop queue wakes four times a minute without invalidating the items list", async () => {
	vi.useFakeTimers();
	native.desktop = true;
	invoke.mockResolvedValue([]);
	const { unmount } = renderHook(() => useMeetingUpload("person", recorder([])));
	try {
		await act(async () => vi.advanceTimersByTimeAsync(60_000));
		expect(invoke.mock.calls.filter(([command]) => command === "get_upload_jobs")).toHaveLength(5);
		expect(query.invalidateQueries).not.toHaveBeenCalled();
		client.accessToken = "renewed";
		const job = { recordingId: "id", state: "queued", meetingId: null };
		invoke.mockResolvedValue([job]);
		window.dispatchEvent(new Event("online"));
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(invoke).toHaveBeenLastCalledWith("configure_upload", expect.objectContaining({ accessToken: "renewed" }));
		expect(query.invalidateQueries).toHaveBeenCalledTimes(1);
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(query.invalidateQueries).toHaveBeenCalledTimes(1);
		invoke.mockResolvedValue([{ ...job, state: "submitted" }]);
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(query.invalidateQueries).toHaveBeenCalledTimes(3);
		expect(query.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["storage-quota"] });
		const calls = invoke.mock.calls.length;
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(invoke).toHaveBeenCalledTimes(calls);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("a desktop stop checks for a newly created legacy upload before the next idle sweep", async () => {
	vi.useFakeTimers();
	native.desktop = true;
	invoke.mockResolvedValue([]);
	const live = recording("finished", { state: "recording", endedAt: null });
	const capture = recorder([live]);
	capture.state.activeId = live.id;
	const { rerender, unmount } = renderHook((capture) => useMeetingUpload("person", capture), {
		initialProps: capture,
	});
	try {
		await act(async () => {});
		rerender(recorder([recording(live.id, {})]));
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(invoke.mock.calls.filter(([command]) => command === "get_upload_jobs")).toHaveLength(2);
		invoke.mockResolvedValue([{ recordingId: live.id, meetingId: null, state: "queued" }]);
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(query.invalidateQueries).toHaveBeenCalledTimes(1);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("a failed desktop read retries in one second and an old authentication refresh cannot configure a new session", async () => {
	vi.useFakeTimers();
	native.desktop = true;
	let finish!: () => void;
	client.refreshSession.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				finish = resolve;
			}),
	);
	invoke
		.mockRejectedValueOnce(new Error("storage_failed"))
		.mockResolvedValueOnce([{ recordingId: "old", state: "authentication_required", meetingId: null }])
		.mockResolvedValue([]);
	const { rerender, unmount } = renderHook((owner) => useMeetingUpload(owner, recorder([])), {
		initialProps: "person",
	});
	try {
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(client.refreshSession).toHaveBeenCalledTimes(1);
		client.accessToken = "next";
		rerender("other");
		await act(async () => finish());
		const configurations = invoke.mock.calls.filter(([command]) => command === "configure_upload");
		expect(configurations).toEqual([
			["configure_upload", expect.objectContaining({ ownerId: "other", accessToken: "next" })],
		]);
		expect(query.invalidateQueries).not.toHaveBeenCalled();
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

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
		// A new owner starts independently, even if the old I/O never settles.
		expect(upload).toHaveBeenCalledTimes(owner === "person" ? 1 : 2);
		expect(upload.mock.calls[0]?.[5].aborted).toBe(owner !== "person");
		await act(async () => finish());
		expect(storage.set.mock.calls.map(([key]) => key)).toEqual(
			owner === "person" ? ["meeting-upload.person.a", "meeting-upload.person.b"] : ["meeting-upload.next.b"],
		);
		expect(upload.mock.calls.map(([, item]) => [item.ownerId, item.id])).toEqual([
			["person", "a"],
			[owner, "b"],
		]);
	} finally {
		unmount();
	}
});

test.each(["resume", "switch", "removed"])(
	"desktop storage pause rechecks the job and owner before requeue: %s",
	async (mode) => {
		vi.useFakeTimers();
		native.desktop = true;
		const job = { recordingId: "r", conversationId: "c", state: "failed", errorCode: "storage_limit" };
		const other = { ...job, recordingId: "other", errorCode: "http_413" };
		let jobs = [job, other];
		invoke.mockImplementation(async (command, args) => {
			if (command === "queue_upload") jobs = [other];
			return command === "get_upload_jobs" && args.ownerId === "person" ? jobs : [];
		});
		const wait = vi.fn<(signal: AbortSignal, resume: () => void) => void>();
		const { rerender, unmount } = renderHook((owner) => useMeetingUpload(owner, recorder([]), wait), {
			initialProps: "person",
		});
		const attempts = () => invoke.mock.calls.filter(([command]) => command === "queue_upload");
		try {
			await act(async () => vi.advanceTimersByTimeAsync(31000));
			expect(wait).toHaveBeenCalledOnce();
			expect(attempts()).toHaveLength(0);
			if (mode === "removed") jobs = [other];
			if (mode === "switch") rerender("next");
			wait.mock.calls[0]?.[1]();
			await act(async () => vi.advanceTimersByTimeAsync(31000));
			expect(attempts()).toEqual(
				mode === "resume" ? [["queue_upload", { ownerId: "person", recordingId: "r", conversationId: "c" }]] : [],
			);
		} finally {
			unmount();
			vi.useRealTimers();
		}
	},
);

test("a foreground burst recovers missed resume and retry deadlines, with no early submission", async () => {
	vi.useFakeTimers();
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	const cut = recording("cut", { state: "interrupted", endedAt: Date.now(), error: "page_closed" });
	upload.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
	const { unmount } = renderHook(() => useMeetingUpload("person", recorder([cut])));
	const resume = () =>
		act(async () => {
			window.dispatchEvent(new Event("pageshow"));
			window.dispatchEvent(new Event("focus"));
			window.dispatchEvent(new Event("yonder-foreground"));
		});
	try {
		await act(async () => {});
		vi.setSystemTime(Date.now() + MEETING_RESUME_WINDOW_MS - 1);
		await resume();
		expect(upload).not.toHaveBeenCalled();
		vi.setSystemTime(Date.now() + 1);
		await resume();
		expect(upload).toHaveBeenCalledTimes(1);
		vi.setSystemTime(Date.now() + 29_999);
		await resume();
		expect(upload).toHaveBeenCalledTimes(1);
		vi.setSystemTime(Date.now() + 1);
		await resume();
		expect(upload).toHaveBeenCalledTimes(2);
		expect(storage.set).toHaveBeenCalledExactlyOnceWith("meeting-upload.person.cut", "submitted");
		await act(async () => vi.advanceTimersByTimeAsync(60_000));
		expect(upload).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
		focus.mockRestore();
		vi.useRealTimers();
	}
});

test("a missed online event resumes a failed legacy upload without waiting for the thirty second retry", async () => {
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	upload.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
	const { unmount } = renderHook(() => useMeetingUpload("person", recorder([recording("net", {})])));
	try {
		await act(async () => {});
		window.dispatchEvent(new Event("offline"));
		await act(async () => {
			window.dispatchEvent(new Event("yonder-foreground"));
		});
		expect(upload).toHaveBeenCalledTimes(2);
		expect(storage.set).toHaveBeenCalledExactlyOnceWith("meeting-upload.person.net", "submitted");
	} finally {
		unmount();
		focus.mockRestore();
	}
});

test.each(["disabled", "revoked"])("a %s legacy producer ignores a late receipt and can restart", async (reason) => {
	let valid = true;
	client.captureSession.mockImplementationOnce(() => () => {
		if (!valid) throw new DOMException("revoked", "AbortError");
	});
	let resolve!: () => void;
	upload
		.mockImplementationOnce(
			() =>
				new Promise<void>((done) => {
					resolve = done;
				}),
		)
		.mockResolvedValue({});
	const capture = recorder([recording("late", {})]);
	const { rerender, unmount } = renderHook((ready) => useMeetingUpload("person", { ...capture, ready }), {
		initialProps: true,
	});
	try {
		if (reason === "disabled") {
			rerender(false);
			expect(upload.mock.calls[0]?.[5].aborted).toBe(true);
		} else valid = false;
		await act(async () => resolve());
		expect(storage.set).not.toHaveBeenCalled();
		expect(query.invalidateQueries).not.toHaveBeenCalled();
		await act(async () => {
			rerender(true);
			window.dispatchEvent(new Event("online"));
		});
		expect(storage.set).toHaveBeenCalledExactlyOnceWith("meeting-upload.person.late", "submitted");
	} finally {
		unmount();
	}
});

test("an unreadable legacy checkpoint waits for the next wake instead of retrying blindly", async () => {
	vi.useFakeTimers();
	storage.get.mockImplementationOnce(() => {
		throw new Error("temporarily unavailable");
	});
	upload.mockResolvedValue({});
	// Release checks only normal stops. Isolate the upload checkpoint by using an expired interruption.
	const expired = recording("read", { state: "interrupted", endedAt: Date.now() - MEETING_RESUME_WINDOW_MS });
	const { unmount } = renderHook(() => useMeetingUpload("person", recorder([expired])));
	try {
		await act(async () => vi.advanceTimersByTimeAsync(60_000));
		expect(upload).not.toHaveBeenCalled();
		expect(storage.get).toHaveBeenCalledTimes(1);
		await act(async () => {
			window.dispatchEvent(new Event("online"));
		});
		expect(upload).toHaveBeenCalledTimes(1);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("a burst of reconnects during upload preserves backoff for a later failure", async () => {
	vi.useFakeTimers();
	let fail!: () => void;
	upload
		.mockImplementationOnce(
			() =>
				new Promise<void>((_, reject) => {
					fail = () => reject(new Error("offline"));
				}),
		)
		.mockResolvedValue({});
	const { unmount } = renderHook(() => useMeetingUpload("person", recorder([recording("pending", {})])));
	try {
		await act(async () => {
			window.dispatchEvent(new Event("online"));
			window.dispatchEvent(new Event("online"));
		});
		await act(async () => fail());
		await act(async () => vi.advanceTimersByTimeAsync(29_999));
		expect(upload).toHaveBeenCalledTimes(1);
		await act(async () => vi.advanceTimersByTimeAsync(1));
		expect(upload).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});
