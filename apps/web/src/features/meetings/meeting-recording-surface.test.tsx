// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { MeetingLiveCurrent } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import type { MeetingRecorderController, MeetingRecording } from "./index.ts";
import { useMeetingRecordingSurface } from "./meeting-recording-surface.tsx";

vi.mock("../../lib/meeting-photos.ts", () => ({ listMeetingPhotos: async () => [], MEETING_PHOTO_LIMIT: 20 }));
const { liveScene } = vi.hoisted(() => ({ liveScene: { value: null as MeetingLiveCurrent | null } }));
vi.mock("./meeting-live-scene.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./meeting-live-scene.ts")>();
	return { ...actual, useMeetingLiveScene: () => liveScene.value };
});

vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useApi: () => ({}),
	useDataQueryClient: () => ({}),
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
	source,
	recovery,
	offline,
	recorder,
}: {
	source: string;
	recovery?: boolean;
	offline?: boolean;
	recorder: MeetingRecorderController;
}) {
	const surface = useMeetingRecordingSurface(
		"owner",
		source,
		{
			recorder,
			active: !recovery && recorder.state.activeId ? active : undefined,
			interrupted: recovery ? { ...active, state: "interrupted" } : undefined,
			start: vi.fn(),
			live: {
				transcript: [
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
	expect(compact).toHaveTextContent("Last line.");
	expect(compact).not.toHaveTextContent("归属待确认");
	screenView.rerender(view("another-bot"));
	expect(screen.queryByText("Last line.")).not.toBeInTheDocument();
	// The recording belongs to the account: elsewhere the capsule still opens it, by first going back
	// to the chat the recording started in (FLOATING-LAYER 2.1).
	showSource.mockClear();
	fireEvent.click(screen.getByRole("button", { name: "Expand recording" }));
	expect(showSource).toHaveBeenCalledWith({ id: "source" });
	expect(screen.queryByRole("dialog", { name: "Meeting" })).not.toBeInTheDocument();
	expect(screen.getByRole("status", { name: "Recording duration" })).toHaveTextContent("00:00:12");
	// Ending asks first (DESIGN 3.4): the capsule's end raises the same confirmation the panel does.
	fireEvent.click(screen.getByRole("button", { name: "End recording" }));
	expect(recorder.stop).not.toHaveBeenCalled();
	fireEvent.click(
		within(await screen.findByRole("dialog", { name: "End this recording?" })).getByRole("button", {
			name: "End recording",
		}),
	);
	await waitFor(() => expect(recorder.stop).toHaveBeenCalledWith("recording"));
	// Back in the recording's chat, the panel the capsule asked for is open.
	screenView.rerender(view("source"));
	expect(await screen.findByRole("dialog", { name: "Meeting" })).toBeInTheDocument();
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
