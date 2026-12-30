// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Conversation, MeetingLiveCurrent } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import type { MeetingRecorderController, MeetingRecording } from "./index.ts";
import { useMeetingRecordingSurface } from "./meeting-recording-surface.tsx";

vi.mock("../../lib/meeting-photos.ts", () => ({ listMeetingPhotos: async () => [], MEETING_PHOTO_LIMIT: 20 }));
const { liveScene, checkScene, setLiveMeetingState, setQueryData, invalidateQueries } = vi.hoisted(() => ({
	liveScene: { value: null as MeetingLiveCurrent | null },
	checkScene: vi.fn(async () => {}),
	setLiveMeetingState: vi.fn(async () => ({})),
	setQueryData: vi.fn(),
	invalidateQueries: vi.fn(async () => undefined),
}));
vi.mock("./meeting-live-scene.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./meeting-live-scene.ts")>();
	return {
		...actual,
		useMeetingLiveScene: (_account: string, check: { current: typeof checkScene }) => {
			check.current = checkScene;
			return liveScene.value;
		},
	};
});

vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useApi: () => ({ setLiveMeetingState }),
	useDataQueryClient: () => ({ setQueryData, invalidateQueries }),
	useMessages: () => ({}),
}));

const active: MeetingRecording & { transportMode: "live" } = {
	id: "recording",
	ownerId: "owner",
	title: "Meeting",
	conversationId: "source",
	transportMode: "live",
	state: "recording",
	startedAt: 1,
	endedAt: null,
	durationMs: 12000,
	savedDurationMs: 5000,
	sampleRate: 16000,
	channels: 1,
	segments: [],
	error: null,
};
function controller(recording: MeetingRecording | undefined): MeetingRecorderController {
	return {
		state: { supported: true, recordings: recording ? [recording] : [], activeId: recording?.id ?? null },
		ready: true,
		busy: false,
		start: vi.fn(),
		stop: vi.fn(),
		resume: vi.fn(),
		reload: vi.fn(),
		readAudio: vi.fn(),
	};
}

function Harness({
	owner = "owner",
	start = vi.fn(),
	source,
	recovery,
	offline,
	liveSummary,
	cloudSpeakersAvailable,
	recorder,
}: {
	owner?: string;
	start?: (target: Conversation) => void;
	source: string;
	recovery?: boolean;
	offline?: boolean;
	liveSummary?: MeetingLiveCurrent["liveSummary"];
	cloudSpeakersAvailable?: boolean;
	recorder: MeetingRecorderController;
}) {
	const surface = useMeetingRecordingSurface(
		owner,
		source,
		{
			recorder,
			active: !recovery && recorder.state.activeId ? active : undefined,
			interrupted: recovery ? { ...active, state: "interrupted" } : undefined,
			start,
			live: {
				liveSummary,
				cloudSpeakersAvailable,
				...(cloudSpeakersAvailable !== undefined ? { meetingId: "cloud-id" } : {}),
				transcript:
					cloudSpeakersAvailable !== undefined
						? "00:00:01.600–00:00:02.900 归属待确认：你好。"
						: [
								"00:00:00.000–00:00:01.500 第1段说话人1：First line.",
								"00:00:01.600–00:00:02.900 归属待确认：我说了归属待确认。",
								"第2段 · 说话人归属待确认",
								"12:30 is the next checkpoint.",
								"00:00:12.000–00:00:13.000 归属待确认：Last line.",
							].join("\n"),
				caption: {
					recordingId: active.id,
					conversationId: "source",
					text: "00:00:12.000–00:00:13.000 归属待确认：Last line.",
					segmentIndex: 1,
					isFinal: true,
				},
				offline: Boolean(offline),
			},
		},
		showSource,
		{ fullScreen: false },
	);
	return (
		<>
			<button type="button" onClick={() => surface.start({ id: source } as Conversation)}>
				Start notes
			</button>
			<span data-testid="listening-chat">{surface.listeningConversationId}</span>
			{surface.status}
			{surface.panel ? (
				<button type="button" onClick={() => void surface.collapse()}>
					Close detail
				</button>
			) : null}
			{surface.panel}
			{surface.endConfirm}
		</>
	);
}

const i18n = createI18n("en");
const showSource = vi.fn();

test("speaker processing is offered only when the server allows a first cloud pass", async () => {
	const recorder = controller(active);
	const view = (allowed: boolean) => (
		<I18nextProvider i18n={i18n}>
			<Harness source="source" recorder={recorder} cloudSpeakersAvailable={allowed} />
		</I18nextProvider>
	);
	const { rerender } = render(view(false));
	await screen.findByRole("dialog", { name: "Meeting" });
	expect(screen.queryByText("Identify speakers after recording")).toBeNull();
	rerender(view(true));
	expect(await screen.findByText("Identify speakers after recording")).toBeVisible();
	rerender(view(false));
	expect(screen.queryByText("Identify speakers after recording")).toBeNull();
});

test("the listening pose stays with its source chat and stops during pause or a live outage", () => {
	const recorder = controller(active);
	const view = (offline = false) => (
		<I18nextProvider i18n={i18n}>
			<Harness source="another-bot" recorder={recorder} offline={offline} />
		</I18nextProvider>
	);
	const { rerender } = render(view());
	const source = screen.getByTestId("listening-chat");
	expect(source).toHaveTextContent("source");
	recorder.state.paused = true;
	rerender(view());
	expect(source).toBeEmptyDOMElement();
	recorder.state.paused = false;
	rerender(view(true));
	expect(source).toBeEmptyDOMElement();
	rerender(view());
	expect(source).toHaveTextContent("source");
	recorder.state.activeId = null;
	rerender(view());
	expect(source).toBeEmptyDOMElement();
});

test("a foreground-only recording shows the app visibility requirement independently of microphone health", async () => {
	const recorder = controller(active);
	recorder.state.foregroundOnly = true;
	const view = () => (
		<I18nextProvider i18n={i18n}>
			<Harness source="source" recorder={recorder} />
		</I18nextProvider>
	);
	const { rerender } = render(view());
	expect(await screen.findByText(/Keep Yonder open/)).toBeVisible();
	expect(screen.getByTestId("listening-chat")).toHaveTextContent("source");
	recorder.state.audioSilent = true;
	rerender(view());
	expect(screen.getByText(/Keep Yonder open/)).toBeVisible();
	expect(screen.getByText(/No sound detected/)).toBeVisible();
	recorder.state.foregroundOnly = false;
	rerender(view());
	expect(screen.queryByText(/Keep Yonder open/)).not.toBeInTheDocument();
});

test("real input faults take priority over a fallback notice and clear when capture recovers", async () => {
	const recorder = controller(active);
	Object.assign(recorder.state, { inputFallback: true, inputRecovering: true, audioSilent: true });
	const view = (source = "source") => (
		<I18nextProvider i18n={i18n}>
			<Harness source={source} recorder={recorder} />
		</I18nextProvider>
	);
	const { rerender } = render(view());
	expect(await screen.findByText("Reconnecting microphone…")).toBeVisible();
	expect(screen.queryByText(/Switched to/)).not.toBeInTheDocument();
	expect(screen.getByTestId("listening-chat")).toBeEmptyDOMElement();
	recorder.state.inputRecovering = false;
	rerender(view());
	expect(screen.getByText("No sound detected. Check your microphone.")).toBeVisible();
	rerender(view("another"));
	expect(screen.getByRole("button", { name: "Expand recording" })).toHaveAccessibleDescription(
		"No sound detected. Check your microphone.",
	);
	recorder.state.paused = true;
	rerender(view("another"));
	expect(screen.getByText("Paused")).toBeVisible();
	recorder.state.paused = false;
	recorder.state.audioSilent = false;
	rerender(view("another"));
	expect(screen.getByText("Built-in mic")).toBeVisible();
	expect(screen.getByTestId("listening-chat")).toHaveTextContent("source");
	recorder.state.inputFallback = false;
	rerender(view("another"));
	expect(screen.getByText("Listening")).toBeVisible();
});

test("transcript reads in its source; elsewhere the capsule returns there to open it", async () => {
	const recorder = controller(active);
	const view = (source: string) => (
		<I18nextProvider i18n={i18n}>
			<Harness source={source} recorder={recorder} />
		</I18nextProvider>
	);
	const screenView = render(view("source"));
	const reading = await screen.findByRole("dialog", { name: "Meeting" });
	expect(within(reading).queryByText(/meeting media storage/i)).not.toBeInTheDocument();
	const log = within(reading).getByRole("log");
	expect([...log.querySelectorAll("p")].map((entry) => entry.textContent)).toEqual([
		"First line.",
		"我说了归属待确认。",
		"12:30 is the next checkpoint.",
		"Last line.",
	]);
	// Live rows keep their times but omit brackets.
	expect([...log.querySelectorAll("time")].map((entry) => entry.textContent)).toEqual(["00:00", "00:01", "00:12"]);
	expect(
		[...log.querySelectorAll("[data-transcript-start-ms]")].map((span) =>
			span.getAttribute("data-transcript-start-ms"),
		),
	).toEqual(["0", "1600", "12000"]);
	expect(log.querySelectorAll("[data-current]")).toHaveLength(1);
	expect(log.querySelector("[data-current]")).toHaveTextContent("Last line.");
	expect(log).not.toHaveTextContent("第1段说话人1");
	expect(log).not.toHaveTextContent("说话人归属待确认");
	expect(within(reading).queryByRole("button", { name: /Pause recording/i })).not.toBeInTheDocument();
	expect(within(reading).queryByRole("button", { name: "Collapse recording" })).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Close detail" }));
	await waitFor(() => expect(screen.queryByRole("dialog", { name: "Meeting" })).not.toBeInTheDocument());
	const compact = screen.getByRole("region", { name: "Recording" });
	expect(compact).not.toHaveTextContent("Last line.");
	expect(compact).not.toHaveTextContent("归属待确认");
	screenView.rerender(view("another-bot"));
	expect(screen.queryByText("Last line.")).not.toBeInTheDocument();
	// The recording belongs to the account: elsewhere the capsule still opens it, by first going back
	// to the chat the recording started in (FLOATING-LAYER 2.1).
	showSource.mockClear();
	fireEvent.click(screen.getByRole("button", { name: "Expand recording" }));
	expect(showSource).toHaveBeenCalledWith({ id: "source" });
	expect(screen.queryByRole("dialog", { name: "Meeting" })).not.toBeInTheDocument();
	expect(screen.getByRole("status", { name: "Recording duration" })).toHaveTextContent("00:12");
	expect(screen.queryByRole("button", { name: "End recording" })).not.toBeInTheDocument();
	screenView.rerender(view("source"));
	expect(await screen.findByRole("dialog", { name: "Meeting" })).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "End recording" }));
	expect(recorder.stop).not.toHaveBeenCalled();
	const confirm = await screen.findByRole("dialog", { name: "End this recording?" });
	expect(confirm).toHaveTextContent("Latest transcript");
	expect(confirm).toHaveTextContent("Last line.");
	expect(confirm).not.toHaveTextContent("First line.");
	fireEvent.click(within(confirm).getByRole("button", { name: "End recording" }));
	await waitFor(() => expect(recorder.stop).toHaveBeenCalledWith("recording"));
});

test("the native return action opens the source conversation, and never starts a recording", async () => {
	const recorder = controller(active);
	const view = (source: string) => (
		<I18nextProvider i18n={i18n}>
			<Harness source={source} recorder={recorder} />
		</I18nextProvider>
	);
	const screenView = render(view("source"));
	fireEvent.click(await screen.findByRole("button", { name: "Close detail" }));
	await screen.findByRole("button", { name: "Expand recording" });
	screenView.rerender(view("another-bot"));
	showSource.mockClear();
	fireEvent(window, new Event("yonder-open-recording"));
	expect(showSource).toHaveBeenCalledWith({ id: "source" });
	expect(recorder.start).not.toHaveBeenCalled();
	screenView.rerender(view("source"));
	expect(await screen.findByRole("dialog", { name: "Meeting" })).toBeInTheDocument();
});

test("end preview uses the most advanced draft as scene and upload responses arrive independently", async () => {
	const recorder = controller(active);
	liveScene.value = {
		clientRecordingId: active.id,
		meetingId: "cloud-recording",
		conversationId: "source",
		title: "Meeting",
		startedAtMs: 1,
		captureState: "recording",
		pausedBy: null,
		endedBy: null,
		sources: [],
		photos: [],
		clips: [],
		transcript: "Saved text",
		liveSummary: { title: "Scene topic", body: "Scene draft", throughMs: 8000 },
	};
	const view = (throughMs: number) => (
		<I18nextProvider i18n={i18n}>
			<Harness
				source="source"
				recorder={recorder}
				liveSummary={{ title: "Upload topic", body: "Upload draft", throughMs }}
			/>
		</I18nextProvider>
	);
	try {
		const screenView = render(view(4000));
		fireEvent.click(await screen.findByRole("button", { name: "End recording" }));
		const preview = await screen.findByRole("dialog", { name: "Scene topic" });
		expect(preview).toHaveTextContent("Scene draft");
		expect(preview).toHaveTextContent("00:00:12 · Updated through 00:00:08");
		screenView.rerender(view(11000));
		const refreshed = await screen.findByRole("dialog", { name: "Upload topic" });
		expect(refreshed).toHaveTextContent("Upload draft");
		expect(refreshed).toHaveTextContent("00:00:12 · Updated through 00:00:11");
	} finally {
		liveScene.value = null;
	}
});

test("a locally stopped recording cannot reappear as a live scene while its last chunks are uploading", () => {
	const recorder = controller({ ...active, state: "ended", endedAt: 13_000 });
	recorder.state.activeId = null;
	liveScene.value = {
		clientRecordingId: active.id,
		meetingId: "cloud-recording",
		conversationId: "source",
		title: "Stopped",
		startedAtMs: 1,
		captureState: "recording",
		pausedBy: null,
		endedBy: null,
		sources: [],
		photos: [],
		clips: [],
		transcript: "Saved text",
	};
	try {
		render(
			<I18nextProvider i18n={i18n}>
				<Harness source="another-bot" recorder={recorder} />
			</I18nextProvider>,
		);
		expect(screen.queryByRole("button", { name: "Expand recording" })).not.toBeInTheDocument();
		expect(screen.getByTestId("listening-chat")).toBeEmptyDOMElement();
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	} finally {
		liveScene.value = null;
	}
});

test("network loss keeps recording, but interrupted recovery offers saved duration and no live meter", async () => {
	const recorder = controller(active);
	const view = render(
		<I18nextProvider i18n={i18n}>
			<Harness source="source" recorder={recorder} offline />
		</I18nextProvider>,
	);
	const dialog = await screen.findByRole("dialog", { name: "Meeting" });
	expect(within(dialog).getByText("Offline. Sync will resume when connected.")).toBeVisible();
	const ended = controller(undefined);
	view.rerender(
		<I18nextProvider i18n={i18n}>
			<Harness source="source" recorder={ended} recovery />
		</I18nextProvider>,
	);
	const recovered = screen.getByRole("region", { name: "Interrupted" });
	expect(recovered).toHaveTextContent("00:00:05");
	expect(recovered).not.toHaveTextContent("Recording continues");
	expect(screen.queryByRole("meter")).not.toBeInTheDocument();
	fireEvent.click(within(recovered).getByRole("button", { name: "Resume recording" }));
	fireEvent.click(within(recovered).getByRole("button", { name: "End recording" }));
	expect(ended.resume).toHaveBeenCalledWith("recording");
	expect(ended.stop).toHaveBeenCalledWith("recording");
});

test("secondary device can remotely end a live recording when the primary device is gone", async () => {
	setLiveMeetingState.mockClear();
	setQueryData.mockClear();
	invalidateQueries.mockClear();
	const recorder = controller(undefined);
	liveScene.value = {
		clientRecordingId: "other-device-recording",
		meetingId: "cloud-recording-remote",
		conversationId: "source",
		title: "Remote Meeting",
		startedAtMs: 1,
		captureState: "recording",
		pausedBy: null,
		endedBy: null,
		sources: [],
		photos: [],
		clips: [],
		transcript: "Remote line.",
	};
	try {
		render(
			<I18nextProvider i18n={i18n}>
				<Harness source="source" recorder={recorder} />
			</I18nextProvider>,
		);
		fireEvent.click(await screen.findByRole("button", { name: "Expand recording" }));
		const dialog = await screen.findByRole("dialog", { name: "Remote Meeting" });
		expect(within(dialog).getByText("Recording notes")).toBeVisible();
		expect(dialog.querySelector(".meeting-recording-clock")).toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: "End recording" }));
		const confirm = await screen.findByRole("dialog", { name: "End this recording?" });
		fireEvent.click(within(confirm).getByRole("button", { name: "End recording" }));
		await waitFor(() => expect(setLiveMeetingState).toHaveBeenCalledWith("cloud-recording-remote", { state: "ended" }));
		expect(setQueryData).toHaveBeenCalled();
		expect(invalidateQueries).toHaveBeenCalled();
	} finally {
		liveScene.value = null;
	}
});

const remoteScene: MeetingLiveCurrent = {
	clientRecordingId: "other-device",
	meetingId: "remote",
	conversationId: "source",
	title: "On phone",
	startedAtMs: 1,
	captureState: "recording",
	pausedBy: null,
	endedBy: null,
	sources: [],
	photos: [],
	clips: [],
	transcript: "From phone",
};

test("a missed remote start opens its panel once without starting the microphone and shows network loss", async () => {
	const recorder = controller(undefined);
	const start = vi.fn();
	checkScene.mockClear();
	checkScene.mockImplementationOnce(async () => {
		liveScene.value = remoteScene;
	});
	try {
		render(
			<I18nextProvider i18n={i18n}>
				<Harness source="source" recorder={recorder} start={start} />
			</I18nextProvider>,
		);
		const button = screen.getByRole("button", { name: "Start notes" });
		fireEvent.click(button);
		fireEvent.click(button);
		const dialog = await screen.findByRole("dialog", { name: "On phone" });
		expect(checkScene).toHaveBeenCalledTimes(1);
		expect(start).not.toHaveBeenCalled();
		expect(recorder.start).not.toHaveBeenCalled();
		vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
		fireEvent(window, new Event("offline"));
		expect(within(dialog).getByText("Offline. Sync will resume when connected.")).toBeVisible();
	} finally {
		liveScene.value = null;
		vi.restoreAllMocks();
	}
});

test("a stale remote scene and a local recording draining its last segment do not block the next start", async () => {
	const recorder = controller(undefined);
	recorder.state.recordings = [{ ...active, state: "ended" }];
	const start = vi.fn();
	liveScene.value = remoteScene;
	checkScene.mockImplementationOnce(async () => {
		liveScene.value = null;
	});
	checkScene.mockImplementationOnce(async () => {
		liveScene.value = { ...remoteScene, clientRecordingId: active.id };
	});
	try {
		render(
			<I18nextProvider i18n={i18n}>
				<Harness source="source" recorder={recorder} start={start} />
			</I18nextProvider>,
		);
		for (let n = 1; n <= 2; n++) {
			fireEvent.click(screen.getByRole("button", { name: "Start notes" }));
			await waitFor(() => expect(start).toHaveBeenCalledTimes(n));
		}
	} finally {
		liveScene.value = null;
	}
});

test("a slow lookup cannot start after switching accounts or unmounting", async () => {
	const start = vi.fn();
	const recorder = controller(undefined);
	const view = (owner: string) => (
		<I18nextProvider i18n={i18n}>
			<Harness owner={owner} source="source" recorder={recorder} start={start} />
		</I18nextProvider>
	);
	const { rerender, unmount } = render(view("one"));
	for (const leave of [() => rerender(view("two")), unmount]) {
		let finish!: () => void;
		checkScene.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				}),
		);
		fireEvent.click(screen.getByRole("button", { name: "Start notes" }));
		leave();
		await act(async () => finish());
		expect(start).not.toHaveBeenCalled();
	}
});

test("a stalled check falls back to the known scene or a fresh local recording", async () => {
	vi.useFakeTimers();
	const start = vi.fn();
	const recorder = controller(undefined);
	try {
		liveScene.value = remoteScene;
		const { rerender } = render(
			<I18nextProvider i18n={i18n}>
				<Harness source="source" recorder={recorder} start={start} />
			</I18nextProvider>,
		);
		for (const scene of [remoteScene, null]) {
			liveScene.value = scene;
			rerender(
				<I18nextProvider i18n={i18n}>
					<Harness source="source" recorder={recorder} start={start} />
				</I18nextProvider>,
			);
			checkScene.mockImplementationOnce(() => new Promise<void>(() => {}));
			fireEvent.click(screen.getByRole("button", { name: "Start notes" }));
			await act(async () => {
				await vi.advanceTimersByTimeAsync(2100);
			});
			if (scene) {
				expect(screen.getByRole("dialog", { name: "On phone" })).toBeVisible();
				expect(start).not.toHaveBeenCalled();
			} else expect(start).toHaveBeenCalledTimes(1);
		}
	} finally {
		liveScene.value = null;
		vi.useRealTimers();
	}
});

test("offline without an existing scene starts locally without a lookup", () => {
	const start = vi.fn();
	checkScene.mockClear();
	const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
	try {
		render(
			<I18nextProvider i18n={i18n}>
				<Harness source="source" recorder={controller(undefined)} start={start} />
			</I18nextProvider>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Start notes" }));
		expect(checkScene).not.toHaveBeenCalled();
		expect(start).toHaveBeenCalledTimes(1);
	} finally {
		online.mockRestore();
	}
});

test("an observer expires only the last confirmed heartbeat, regardless of local clock or uploads", () => {
	vi.useFakeTimers();
	const recorder = controller(undefined);
	liveScene.value = { ...remoteScene, serverAtMs: 120000, captureConfirmedAt: 1000 };
	const view = () => (
		<I18nextProvider i18n={i18n}>
			<Harness source="source" recorder={recorder} />
		</I18nextProvider>
	);
	try {
		const { rerender } = render(view());
		const capsule = screen.getByRole("button", { name: "Expand recording" });
		expect(capsule).not.toHaveTextContent("Recording status unknown");
		act(() => vi.advanceTimersByTime(999));
		liveScene.value = { ...liveScene.value, transcript: "More uploads" };
		rerender(view());
		act(() => vi.advanceTimersByTime(1));
		expect(capsule).toHaveTextContent("Recording status unknown");
		liveScene.value = { ...liveScene.value, serverAtMs: 121100, captureConfirmedAt: 121000 };
		rerender(view());
		expect(capsule).not.toHaveTextContent("Recording status unknown");
	} finally {
		liveScene.value = null;
		vi.useRealTimers();
	}
});
