// @vitest-environment jsdom
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { MEETING_RESUME_WINDOW_MS, type MeetingRecorderState } from "../features/meetings/index.ts";
import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { useFrameMeeting } from "./use-frame-meeting.ts";
import { useMeetingRecorder } from "./use-meeting-recorder.ts";

const { invoke, report, supported, mac, microphoneStatus, requestMicrophone } = vi.hoisted(() => ({
	invoke: vi.fn(),
	report: vi.fn(),
	supported: { value: true, observe: false, android: false },
	mac: { enabled: false },
	microphoneStatus: vi.fn(),
	requestMicrophone: vi.fn(),
}));
vi.mock("../lib/performance-hours.ts", () => ({
	isRecordingPollObserved: () => supported.observe,
	reportRecordingPoll: report,
}));
vi.mock("../lib/keychain.ts", async (original) => ({
	...(await original<object>()),
	isTauri: () => mac.enabled || supported.android,
}));
vi.mock("../lib/platform.ts", async (original) => ({
	...(await original<object>()),
	isMacDesktopShell: () => mac.enabled,
	currentPlatform: () => (supported.android ? "android" : "desktop"),
	isDesktopExperience: () => !supported.android,
}));
vi.mock("../lib/mac-permissions.ts", () => ({
	macPermissionStatus: microphoneStatus,
	requestMacMicrophone: requestMicrophone,
}));
vi.mock("../lib/meeting-recorder.ts", async (original) => ({
	...(await original<object>()),
	invokeMeetingRecorder: invoke,
	meetingRecorderSupported: () => supported.value,
}));
vi.mock("./use-device-location.ts", () => ({ useDeviceLocation: () => {} }));
vi.mock("./use-meeting-live.ts", () => ({
	useMeetingLive: () => ({ caption: null, offline: false, meetingId: null }),
}));
vi.mock("./use-meeting-upload.ts", () => ({ useMeetingUpload: () => {} }));
vi.mock("./use-meeting-backup.ts", () => ({ useMeetingBackup: () => ({}) }));
afterEach(() => {
	vi.clearAllMocks();
	invoke.mockReset();
	supported.value = true;
	supported.observe = false;
	supported.android = false;
	mac.enabled = false;
});

const saved: MeetingRecorderState = {
	supported: true,
	activeId: null,
	recordings: [
		{
			id: "saved",
			ownerId: "person",
			title: "Meeting",
			state: "interrupted",
			startedAt: 1,
			endedAt: 2,
			durationMs: 4000,
			savedDurationMs: 4000,
			sampleRate: 16000,
			channels: 1,
			segments: [{ index: 0, durationMs: 4000, byteLength: 128044 }],
			error: null,
		},
	],
};

const i18n = createI18n("en");
function NoticeContext({ children }: { children: ReactNode }) {
	return (
		<I18nextProvider i18n={i18n}>
			<AppNoticeProvider scope="person">{children}</AppNoticeProvider>
		</I18nextProvider>
	);
}

test("recovering native state never starts capture, and closing the view never stops it", async () => {
	invoke.mockResolvedValue(saved);
	const { result, unmount } = renderHook(() => useMeetingRecorder("person"));
	await waitFor(() => expect(result.current.state.recordings[0]?.state).toBe("interrupted"));
	expect(invoke).toHaveBeenCalledWith("set_owner", { ownerId: "person" });
	unmount();
	expect(invoke.mock.calls.map(([command]) => command)).toEqual(["set_owner"]);
});

test("active capture samples levels every 100ms and discards a stale poll after stop", async () => {
	vi.useFakeTimers();
	supported.observe = true;
	let finishPoll: (state: MeetingRecorderState) => void = () => {};
	mac.enabled = true;
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	const active: MeetingRecorderState = {
		...saved,
		activeId: "saved",
		audioLevel: 0.5,
		recordings: saved.recordings.map((row) => ({ ...row, state: "recording", endedAt: null })),
	};
	invoke.mockResolvedValueOnce(active).mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finishPoll = resolve;
			}),
	);
	const { result, unmount } = renderHook(() => useMeetingRecorder("person"));
	await act(async () => {});
	await act(async () => vi.advanceTimersByTimeAsync(100));
	expect(invoke).toHaveBeenCalledTimes(2);
	expect(invoke).toHaveBeenLastCalledWith("get_state", { ownerId: "person" });
	invoke.mockResolvedValueOnce(saved);
	await act(async () => result.current.stop("saved"));
	await act(async () => finishPoll(active));
	expect(result.current.state.activeId).toBeNull();
	expect(report).not.toHaveBeenCalled();
	focus.mockRestore();
	unmount();
	vi.useRealTimers();
});

test("only foreground native polls of the same active recording report timing, even when diagnostics fail", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
	mac.enabled = true;
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	const live = { ...saved.recordings[0], id: "live", state: "recording", endedAt: null };
	const full = { ...saved, activeId: "live", historyRevision: 7, recordings: [...saved.recordings, live] };
	const partial = { ...full, activeOnly: true, recordings: [], activeDurationMs: 4100 };
	invoke.mockResolvedValue(full);
	const { result, unmount } = renderHook(() => useMeetingRecorder("person"));
	const tick = (ms = 100) => act(async () => vi.advanceTimersByTimeAsync(ms));
	try {
		await tick(0);
		await tick();
		expect(focus).not.toHaveBeenCalled();
		expect(report).not.toHaveBeenCalled();
		supported.observe = true;
		invoke.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(full), 17)));
		await tick(117);
		expect(report).toHaveBeenLastCalledWith(17, 4000, "full");
		invoke.mockResolvedValueOnce({ ...full, activeOnly: true, recordings: [live] });
		await tick();
		expect(report).toHaveBeenLastCalledWith(0, 4000, "active");
		report.mockImplementationOnce(() => {
			throw new Error("metrics unavailable");
		});
		invoke.mockResolvedValueOnce(partial);
		await tick();
		expect(report).toHaveBeenLastCalledWith(0, 4100, "progress");
		expect(result.current.state.recordings[1]?.durationMs).toBe(4100);
		invoke.mockRejectedValueOnce(new Error("unavailable"));
		await tick();
		expect(report).toHaveBeenLastCalledWith(0, 4100, "error");
		focus.mockReturnValue(false);
		await tick(1000);
		focus.mockReturnValue(true);
		invoke.mockResolvedValueOnce({ ...partial, activeDurationMs: 1 });
		await tick();
		invoke.mockResolvedValueOnce(saved);
		await tick();
		expect(report).toHaveBeenCalledTimes(4);
	} finally {
		focus.mockRestore();
		unmount();
		vi.useRealTimers();
	}
});

test("desktop updates the active row every 100ms without replacing saved history", async () => {
	vi.useFakeTimers();
	mac.enabled = true;
	const active = { ...saved.recordings[0], id: "live", state: "recording", endedAt: null, inputId: "headset" };
	const full = { ...saved, activeId: "live", historyRevision: 7, recordings: [...saved.recordings, active] };
	const updated = {
		...active,
		durationMs: 5010,
		savedDurationMs: 5000,
		segments: [...(saved.recordings[0]?.segments ?? []), { index: 1, durationMs: 1000, byteLength: 32044 }],
	};
	const poll = { ...full, activeOnly: true, audioLevel: 0.8, inputFallback: true, recordings: [updated] };
	invoke.mockResolvedValueOnce(full).mockImplementation(async () => structuredClone(poll));
	const { result, unmount } = renderHook(() => useMeetingRecorder("person"));
	const tick = (ms = 100) => act(async () => vi.advanceTimersByTimeAsync(ms));
	try {
		await tick();
		const snapshot = result.current.state;
		expect(snapshot).toMatchObject({
			audioLevel: 0.8,
			inputFallback: true,
			recordings: [...saved.recordings, updated],
		});
		expect(snapshot.recordings[0]).toBe(saved.recordings[0]);
		await tick(900);
		expect(invoke).toHaveBeenCalledTimes(11);
		for (const [index, call] of invoke.mock.calls.slice(1).entries())
			expect(call).toEqual([
				"get_state",
				{
					ownerId: "person",
					historyRevision: 7,
					knownActive: { id: "live", inputId: "headset", segmentCount: index === 0 ? 1 : 2 },
				},
			]);
		expect(result.current.state).toBe(snapshot);
		// A background mutation replaces history, even with the same number of recordings.
		const changed = { ...saved.recordings[0], conversationId: "bound" };
		invoke.mockResolvedValueOnce({ ...full, historyRevision: 8, recordings: [changed, updated] });
		await tick();
		expect(result.current.state.recordings[0]).toEqual(changed);
		invoke.mockResolvedValueOnce(saved);
		await tick();
		expect(invoke).toHaveBeenLastCalledWith("get_state", {
			ownerId: "person",
			historyRevision: 8,
			knownActive: { id: "live", inputId: "headset", segmentCount: 2 },
		});
		expect(result.current.state.activeId).toBeNull();
		expect(result.current.state.recordings).toEqual(saved.recordings);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("desktop progress reuses committed segments until a new row arrives", async () => {
	vi.useFakeTimers();
	mac.enabled = true;
	const active = { ...saved.recordings[0], id: "live", state: "recording", endedAt: null, inputId: "headset" };
	const full = { ...saved, activeId: "live", historyRevision: 7, recordings: [...saved.recordings, active] };
	const partial = { ...full, activeOnly: true, recordings: [], activeDurationMs: 4100, audioLevel: 0.3 };
	invoke.mockResolvedValueOnce(full).mockResolvedValue(partial);
	const { result, unmount } = renderHook(() => useMeetingRecorder("person"));
	const tick = () => act(async () => vi.advanceTimersByTimeAsync(100));
	try {
		await tick();
		const snapshot = result.current.state;
		expect(snapshot.audioLevel).toBe(0.3);
		expect(snapshot.recordings[0]).toBe(saved.recordings[0]);
		expect(snapshot.recordings[1]?.segments).toBe(active.segments);
		expect(snapshot.recordings[1]).toEqual({ ...active, durationMs: 4100 });
		await tick();
		expect(result.current.state).toBe(snapshot);
		const replacement = {
			...active,
			inputId: "internal",
			segments: [{ index: 0, durationMs: 4000, byteLength: 128046 }],
		};
		invoke.mockResolvedValueOnce({ ...full, activeOnly: true, inputFallback: true, recordings: [replacement] });
		await tick();
		expect(result.current.state.inputFallback).toBe(true);
		expect(result.current.state.recordings[1]).toEqual(replacement);
		invoke.mockResolvedValueOnce({ ...partial, paused: true, audioLevel: 0 });
		await tick();
		expect(invoke).toHaveBeenLastCalledWith("get_state", {
			ownerId: "person",
			historyRevision: 7,
			knownActive: { id: "live", inputId: "internal", segmentCount: 1 },
		});
		expect(result.current.state.paused).toBe(true);
		expect(result.current.state.recordings[1]?.segments).toBe(replacement.segments);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("invalid partial replies and failed reads keep the last full list and force a fresh read", async () => {
	vi.useFakeTimers();
	mac.enabled = true;
	const full = {
		...saved,
		activeId: "saved",
		historyRevision: 9,
		recordings: [{ ...saved.recordings[0], state: "recording" }],
	};
	const partial = { ...full, activeOnly: true, audioLevel: 0.9 };
	invoke.mockResolvedValue(full);
	const { result, rerender, unmount } = renderHook((owner: string) => useMeetingRecorder(owner), {
		initialProps: "person",
	});
	const tick = (ms = 100) => act(async () => vi.advanceTimersByTimeAsync(ms));
	try {
		await tick(0);
		const state = result.current.state;
		for (const invalid of [
			{ ...partial, historyRevision: 10 },
			{ ...partial, recordings: [] },
			{ ...full, recordings: [] },
			{ ...partial, recordings: [], activeDurationMs: 3999 },
			{ ...partial, recordings: [], activeDurationMs: Number.NaN },
			{ ...partial, recordings: [], activeDurationMs: 4200, activeOnly: false },
			{ ...partial, activeDurationMs: 4200 },
			{ ...partial, recordings: [{ ...saved.recordings[0], ownerId: "other" }] },
			{ ...partial, activeId: "different", recordings: [{ ...saved.recordings[0], id: "different" }] },
		]) {
			invoke.mockResolvedValueOnce(invalid);
			await tick();
			expect(result.current.state).toBe(state);
			await tick();
			expect(invoke).toHaveBeenLastCalledWith("get_state", { ownerId: "person" });
		}
		invoke.mockRejectedValueOnce(new Error("unavailable"));
		await tick();
		await tick(1000);
		expect(invoke).toHaveBeenLastCalledWith("get_state", { ownerId: "person" });
		invoke.mockResolvedValueOnce(partial).mockResolvedValue({ ...saved, recordings: [] });
		rerender("other");
		await tick();
		expect(invoke).toHaveBeenLastCalledWith("get_state", { ownerId: "other" });
		expect(result.current.state.recordings).toEqual([]);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("an idle native recorder polls four times per minute and a start restores 100ms levels", async () => {
	vi.useFakeTimers();
	mac.enabled = true;
	microphoneStatus.mockResolvedValue({ microphone: "granted" });
	invoke.mockResolvedValue({ ...saved, recordings: [] });
	const { result, unmount } = renderHook(() => useMeetingRecorder("person"));
	try {
		await act(async () => vi.advanceTimersByTimeAsync(60_000));
		expect(invoke.mock.calls.filter(([command]) => command === "get_state")).toHaveLength(4);
		const active = { ...saved, activeId: "saved", audioLevel: 0.1 };
		invoke.mockResolvedValueOnce(active).mockResolvedValue({ ...active, audioLevel: 0.8 });
		await act(async () => result.current.start("Meeting"));
		expect(result.current.state.audioLevel).toBe(0.1);
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(result.current.state.audioLevel).toBe(0.8);
		invoke.mockResolvedValue({ ...saved, recordings: [] });
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(result.current.state.activeId).toBeNull();
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("native restart recovery is seen within a second even without foreground events", async () => {
	vi.useFakeTimers();
	mac.enabled = true;
	invoke
		.mockResolvedValueOnce({
			...saved,
			recordings: saved.recordings.map((recording) => ({
				...recording,
				endedAt: Date.now(),
				error: "meeting_app_restarting_live",
			})),
		})
		.mockResolvedValue({ ...saved, activeId: "saved" });
	const { result, unmount } = renderHook(() => useMeetingRecorder("person"));
	try {
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(result.current.state.activeId).toBe("saved");
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("online and foreground wakes coalesce behind a pending poll and stay scoped to the owner", async () => {
	vi.useFakeTimers();
	mac.enabled = true;
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	let finish!: (state: MeetingRecorderState) => void;
	const empty = { ...saved, recordings: [] };
	invoke
		.mockResolvedValueOnce(empty)
		.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		)
		.mockResolvedValue(empty);
	const { result, rerender, unmount } = renderHook((user) => useMeetingRecorder(user), { initialProps: "person" });
	try {
		await act(async () => {});
		window.dispatchEvent(new Event("yonder-foreground"));
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(invoke).toHaveBeenCalledTimes(2);
		window.dispatchEvent(new Event("online"));
		window.dispatchEvent(new Event("focus"));
		await act(async () => vi.advanceTimersByTimeAsync(200));
		expect(invoke).toHaveBeenCalledTimes(2);
		await act(async () => finish(empty));
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(invoke).toHaveBeenCalledTimes(3);
		invoke.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		window.dispatchEvent(new Event("online"));
		await act(async () => vi.advanceTimersByTimeAsync(100));
		const stale = result.current;
		rerender("other");
		await act(async () => finish(saved));
		await act(async () => stale.reload());
		await act(async () => stale.stop("saved"));
		expect(result.current.state.recordings).toEqual([]);
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(invoke).toHaveBeenLastCalledWith("set_owner", { ownerId: "other" });
	} finally {
		unmount();
		focus.mockRestore();
		vi.useRealTimers();
	}
});

test("a shell without the recorder plugin answers nothing and the frame keeps rendering", async () => {
	invoke.mockResolvedValue(null);
	const { result } = renderHook(() => useMeetingRecorder("person"));
	await waitFor(() => expect(result.current.ready).toBe(true));
	expect(result.current.state).toEqual({ supported: false, activeId: null, recordings: [] });
});

test("the start button calls the independent native recorder, not speech transcription", async () => {
	invoke.mockResolvedValue(saved);
	const { result } = renderHook(() => useMeetingRecorder("person"));
	await waitFor(() => expect(result.current.ready).toBe(true));
	await act(async () => result.current.start("Planning"));
	expect(invoke).toHaveBeenLastCalledWith("start", { ownerId: "person", title: "Planning" });
});

test("input diagnostics follow only the active unpaused recording for the current owner", async () => {
	const diagnostics = { audioSilent: true, inputRecovering: true, inputFallback: true };
	const active = { ...saved, activeId: "saved", ...diagnostics };
	invoke.mockResolvedValue(active);
	const { result, rerender } = renderHook(({ owner }) => useMeetingRecorder(owner), {
		initialProps: { owner: "person" },
	});
	await waitFor(() => expect(result.current.state).toMatchObject(diagnostics));
	invoke.mockResolvedValue({ ...active, paused: true });
	await act(() => result.current.reload());
	expect(result.current.state.inputRecovering).toBeUndefined();
	expect(result.current.state.audioSilent).toBeUndefined();
	invoke.mockResolvedValue({ ...saved, ...diagnostics });
	rerender({ owner: "other" });
	await waitFor(() => expect(result.current.ready).toBe(true));
	expect(result.current.state.inputFallback).toBeUndefined();
});

test("old owner responses cannot populate the next owner's recordings", async () => {
	let finish: (state: MeetingRecorderState) => void = () => {};
	invoke
		.mockImplementationOnce(
			() =>
				new Promise<MeetingRecorderState>((resolve) => {
					finish = resolve;
				}),
		)
		.mockResolvedValue({ supported: true, activeId: null, recordings: [] });
	const { result, rerender } = renderHook(({ owner }) => useMeetingRecorder(owner), {
		initialProps: { owner: "person" },
	});
	rerender({ owner: "other" });
	await waitFor(() => expect(result.current.ready).toBe(true));
	await act(async () => finish(saved));
	expect(result.current.state.recordings).toEqual([]);
	expect(invoke).toHaveBeenLastCalledWith("set_owner", { ownerId: "other" });
});

test("browser fallback does not request microphone or invoke a native command", async () => {
	supported.value = false;
	const { result } = renderHook(() => useMeetingRecorder("person"));
	await waitFor(() => expect(result.current.ready).toBe(true));
	await act(async () => result.current.start("Meeting"));
	expect(result.current.state.supported).toBe(false);
	expect(invoke).not.toHaveBeenCalled();
});

test("mobile permission and notification errors become actionable messages without raw paths", async () => {
	invoke.mockResolvedValue(saved);
	const onActionError = vi.fn();
	const { result } = renderHook(() => useMeetingRecorder("person", onActionError));
	await waitFor(() => expect(result.current.ready).toBe(true));
	for (const [native, expected] of [
		["microphone_denied", "permission_denied"],
		["microphone_unavailable", "audio_unavailable"],
		["wrong_owner", "owner_mismatch"],
		["meeting_recorder_wrongOwner", "owner_mismatch"],
		["notifications_denied", "notifications_required"],
		["notifications_disabled", "notifications_required"],
	] as const) {
		invoke.mockRejectedValueOnce(`${native}: /private/internal/path`);
		await act(async () => result.current.start("Meeting"));
		expect(onActionError).toHaveBeenLastCalledWith(expected);
	}
});

test("Android requests only the microphone, then starts the original recording once", async () => {
	supported.android = true;
	const active = {
		...saved,
		activeId: "saved",
		foregroundOnly: true,
		recordings: saved.recordings.map((row) => ({ ...row, state: "recording", endedAt: null })),
	};
	invoke
		.mockResolvedValueOnce(saved)
		.mockResolvedValueOnce(true)
		.mockResolvedValueOnce(active)
		.mockResolvedValue(saved);
	const { result } = renderHook(() => useMeetingRecorder("person"));
	await waitFor(() => expect(result.current.ready).toBe(true));
	await act(async () => {
		await Promise.all([result.current.start("Meeting", "chat", true, "live"), result.current.start("Duplicate")]);
	});
	expect(invoke.mock.calls).toEqual([
		["set_owner", { ownerId: "person" }],
		["request_microphone", {}],
		[
			"start",
			{ ownerId: "person", title: "Meeting", conversationId: "chat", separateSpeakers: true, transportMode: "live" },
		],
	]);
	expect(result.current.state.foregroundOnly).toBe(true);
	await act(async () => {
		await result.current.stop("saved");
	});
	expect(result.current.state.foregroundOnly).toBeUndefined();
});

test("Android denial leaves the saved audio alone; only manual continuation can ask again", async () => {
	supported.android = true;
	const interrupted = {
		...saved,
		recordings: saved.recordings.map((row) => ({ ...row, endedAt: Date.now(), error: "foreground_only_backgrounded" })),
	};
	invoke.mockResolvedValue(interrupted);
	const onError = vi.fn();
	const { result } = renderHook(() => useMeetingRecorder("person", onError));
	await waitFor(() => expect(result.current.ready).toBe(true));
	invoke.mockResolvedValueOnce(false);
	await act(async () => result.current.resume?.("saved"));
	expect(onError).toHaveBeenCalledWith("permission_denied");
	expect(result.current.state.recordings).toEqual(interrupted.recordings);
	expect(result.current.busy).toBe(false);
	await act(async () => result.current.recover("saved"));
	invoke.mockResolvedValueOnce(true);
	await act(async () => result.current.resume?.("saved"));
	expect(invoke.mock.calls.map(([command]) => command)).toEqual([
		"set_owner",
		"request_microphone",
		"request_microphone",
		"resume",
	]);
	expect(invoke).toHaveBeenLastCalledWith("resume", { ownerId: "person", recordingId: "saved" });
});

test.each(["switch", "close"])("Android ignores a late grant after owner %s", async (change) => {
	supported.android = true;
	let allow = () => {};
	invoke
		.mockResolvedValue(saved)
		.mockResolvedValueOnce(saved)
		.mockImplementationOnce(
			() =>
				new Promise<boolean>((resolve) => {
					allow = () => resolve(true);
				}),
		);
	const { result, rerender, unmount } = renderHook(({ owner }) => useMeetingRecorder(owner), {
		initialProps: { owner: "person" },
	});
	await waitFor(() => expect(result.current.ready).toBe(true));
	let pending: Promise<void> | undefined;
	await act(async () => {
		pending = result.current.start("Meeting");
	});
	expect(invoke).toHaveBeenLastCalledWith("request_microphone", {});
	if (change === "switch") rerender({ owner: "someone-else" });
	else unmount();
	await act(async () => {
		allow();
		await pending;
	});
	expect(invoke.mock.calls.map(([command]) => command)).not.toContain("start");
});

test("Android does not request access for an expired interrupted recording", async () => {
	supported.android = true;
	invoke.mockResolvedValue(saved);
	const onError = vi.fn();
	const { result } = renderHook(() => useMeetingRecorder("person", onError));
	await waitFor(() => expect(result.current.ready).toBe(true));
	await act(async () => result.current.resume?.("saved"));
	expect(onError).toHaveBeenCalledWith("resume_expired");
	expect(invoke.mock.calls.map(([command]) => command)).toEqual(["set_owner"]);
});

test("Android rechecks the continuation window when the microphone prompt returns", async () => {
	supported.android = true;
	const endedAt = Date.now();
	invoke.mockResolvedValue({ ...saved, recordings: saved.recordings.map((row) => ({ ...row, endedAt })) });
	const onError = vi.fn();
	const { result } = renderHook(() => useMeetingRecorder("person", onError));
	await waitFor(() => expect(result.current.ready).toBe(true));
	const clock = vi.spyOn(Date, "now");
	try {
		invoke.mockImplementationOnce(async () => {
			clock.mockReturnValue(endedAt + MEETING_RESUME_WINDOW_MS);
			return true;
		});
		await act(async () => result.current.resume?.("saved"));
		expect(onError).toHaveBeenCalledWith("resume_expired");
		expect(invoke.mock.calls.map(([command]) => command)).toEqual(["set_owner", "request_microphone"]);
	} finally {
		clock.mockRestore();
	}
});

test("Mac capture honors microphone denial and only an explicit action can show a new prompt", async () => {
	mac.enabled = true;
	invoke.mockResolvedValue(saved);
	microphoneStatus.mockResolvedValue({ microphone: "default" });
	requestMicrophone.mockResolvedValue(false);
	const onActionError = vi.fn();
	const { result } = renderHook(() => useMeetingRecorder("person", onActionError));
	await waitFor(() => expect(result.current.ready).toBe(true));
	await act(async () => result.current.recover("saved"));
	expect(requestMicrophone).not.toHaveBeenCalled();
	expect(invoke.mock.calls.map(([command]) => command)).toEqual(["set_owner"]);
	await act(async () => result.current.start("Meeting"));
	expect(requestMicrophone).toHaveBeenCalledTimes(1);
	expect(onActionError).toHaveBeenLastCalledWith("permission_denied");
	expect(invoke.mock.calls.map(([command]) => command)).toEqual(["set_owner"]);
});

test("a microphone grant received after the recorder view closes cannot start capture", async () => {
	mac.enabled = true;
	invoke.mockResolvedValue(saved);
	microphoneStatus.mockResolvedValue({ microphone: "default" });
	let allow = () => {};
	requestMicrophone.mockImplementationOnce(
		() =>
			new Promise<boolean>((resolve) => {
				allow = () => resolve(true);
			}),
	);
	const { result, unmount } = renderHook(() => useMeetingRecorder("person"));
	await waitFor(() => expect(result.current.ready).toBe(true));
	let attempt: Promise<void> | undefined;
	await act(async () => {
		attempt = result.current.start("Meeting");
	});
	expect(requestMicrophone).toHaveBeenCalledTimes(1);
	unmount();
	allow();
	await attempt;
	expect(invoke).not.toHaveBeenCalledWith("start", { ownerId: "person", title: "Meeting" });
});

test.each(["audio_interrupted", "meeting_app_restarting"])(
	"opening the app after %s requires a tap to continue the saved recording",
	async (error) => {
		mac.enabled = true;
		microphoneStatus.mockResolvedValue({ microphone: "granted" });
		invoke.mockResolvedValue({
			...saved,
			recordings: saved.recordings.map((recording) => ({ ...recording, error, endedAt: Date.now() })),
		});
		const { result } = renderHook(() => useFrameMeeting("person"), { wrapper: NoticeContext });
		await waitFor(() => expect(result.current.interrupted?.id).toBe("saved"));
		expect(invoke).not.toHaveBeenCalledWith("resume", { ownerId: "person", recordingId: "saved" });
		expect(microphoneStatus).not.toHaveBeenCalled();
		await act(async () => result.current.recorder.resume?.("saved"));
		expect(invoke).toHaveBeenCalledWith("resume", { ownerId: "person", recordingId: "saved" });
	},
);

test("a confirmed update resumes the recorded session on relaunch without requesting permission", async () => {
	mac.enabled = true;
	microphoneStatus.mockResolvedValue({ microphone: "granted" });
	invoke.mockResolvedValue({
		...saved,
		recordings: saved.recordings.map((recording) => ({
			...recording,
			error: "meeting_app_restarting_live",
			endedAt: Date.now(),
		})),
	});
	renderHook(() => useFrameMeeting("person"), { wrapper: NoticeContext });
	await waitFor(() => expect(invoke).toHaveBeenCalledWith("resume", { ownerId: "person", recordingId: "saved" }));
	expect(requestMicrophone).not.toHaveBeenCalled();
});

test("a live Mac recording can recover from a brief audio interruption in the same session", async () => {
	mac.enabled = true;
	microphoneStatus.mockResolvedValue({ microphone: "granted" });
	vi.useFakeTimers();
	invoke.mockResolvedValue({
		...saved,
		activeId: "saved",
		recordings: saved.recordings.map((recording) => ({ ...recording, state: "recording", endedAt: null })),
	});
	const { result, unmount } = renderHook(() => useFrameMeeting("person"), { wrapper: NoticeContext });
	try {
		await act(async () => {});
		expect(result.current.active?.id).toBe("saved");
		invoke.mockResolvedValue({
			...saved,
			recordings: saved.recordings.map((recording) => ({
				...recording,
				error: "audio_interrupted",
				endedAt: Date.now(),
			})),
		});
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(invoke).toHaveBeenCalledWith("resume", { ownerId: "person", recordingId: "saved" });
		expect(requestMicrophone).not.toHaveBeenCalled();
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("only an observed interruption of the active recording is announced", async () => {
	vi.useFakeTimers();
	invoke.mockResolvedValue(saved);
	const { unmount } = renderHook(() => useFrameMeeting("person"), { wrapper: NoticeContext });
	try {
		await act(async () => {});
		const status = screen.getByRole("status");
		expect(status.textContent).toBe("");
		invoke.mockResolvedValue({
			...saved,
			activeId: "saved",
			recordings: saved.recordings.map((recording) => ({ ...recording, state: "recording" })),
		});
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		invoke.mockResolvedValue(saved);
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(status.textContent).toBe(i18n.t("meetingRecorder.interrupted"));
		await act(async () => vi.advanceTimersByTimeAsync(5500));
		expect(status.textContent).toBe("");
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test("unchanged native snapshots never rerender the frame, same-size changes and live levels still propagate", async () => {
	vi.useFakeTimers();
	let snapshot = structuredClone(saved);
	invoke.mockImplementation(async () => structuredClone(snapshot));
	let renders = 0;
	const { result, unmount } = renderHook(() => {
		renders++;
		return useMeetingRecorder("person");
	});
	try {
		await act(async () => {});
		const readyRenders = renders;
		await act(async () => vi.advanceTimersByTimeAsync(5000));
		expect(renders).toBe(readyRenders);
		const part = snapshot.recordings[0]?.segments[0];
		if (!part) throw new Error("missing segment");
		part.byteLength++;
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		expect(result.current.state.recordings[0]?.segments[0]?.byteLength).toBe(part.byteLength);
		snapshot = { ...snapshot, activeId: "saved", audioLevel: 0.1 };
		await act(async () => vi.advanceTimersByTimeAsync(1000));
		snapshot.audioLevel = 0.9;
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(result.current.state.audioLevel).toBe(0.9);
		snapshot = { ...saved, recordings: [] };
		await act(async () => vi.advanceTimersByTimeAsync(100));
		expect(result.current.state.recordings).toHaveLength(0);
	} finally {
		unmount();
		vi.useRealTimers();
	}
});

test.each(["progress", "no progress", "paused", "permission lost"])(
	"an updated Mac can recover a later capture interruption only after fresh saved audio: %s",
	async (mode) => {
		mac.enabled = true;
		vi.useFakeTimers();
		microphoneStatus.mockResolvedValue({ microphone: "granted" });
		const interruption = (error: string): MeetingRecorderState => ({
			...saved,
			recordings: saved.recordings.map((r) => ({ ...r, error, endedAt: Date.now() })),
		});
		const active = (progress: boolean): MeetingRecorderState => ({
			...saved,
			activeId: "saved",
			paused: mode === "paused",
			recordings: saved.recordings.map((r) => ({
				...r,
				state: "recording",
				endedAt: null,
				...(progress
					? {
							durationMs: 8000,
							savedDurationMs: 8000,
							segments: [...r.segments, { index: 1, durationMs: 4000, byteLength: 128044 }],
						}
					: {}),
			})),
		});
		let snapshot = interruption("meeting_app_restarting_live");
		invoke.mockImplementation(async (command) => {
			if (command === "resume") snapshot = active(false);
			return snapshot;
		});
		const { result, unmount } = renderHook(() => useFrameMeeting("person"), { wrapper: NoticeContext });
		try {
			await act(async () => {});
			const resumes = () => invoke.mock.calls.filter(([command]) => command === "resume");
			expect(resumes()).toHaveLength(1);
			expect(result.current.active?.id).toBe("saved");
			snapshot = active(mode !== "no progress");
			await act(async () => vi.advanceTimersByTimeAsync(110));
			if (mode === "permission lost") microphoneStatus.mockResolvedValue({ microphone: "default" });
			snapshot = {
				...saved,
				recordings: snapshot.recordings.map((r) => ({
					...r,
					state: "interrupted",
					error: "meeting_audio_capture_interrupted",
					endedAt: Date.now(),
				})),
			};
			await act(async () => vi.advanceTimersByTimeAsync(110));
			expect(resumes()).toHaveLength(mode === "progress" ? 2 : 1);
			expect(requestMicrophone).not.toHaveBeenCalled();
		} finally {
			unmount();
			vi.useRealTimers();
		}
	},
);
