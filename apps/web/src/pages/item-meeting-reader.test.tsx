// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import type { MeetingRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { Ref } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MeetingReading } from "./item-meeting-reader.tsx";

const audioState = vi.hoisted(() => ({
	mounts: 0,
	unmounts: 0,
	seekTo: vi.fn(),
}));

vi.mock("@yonder/ui-data", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@yonder/ui-data")>();
	return { ...actual, usePerson: () => ({ id: "usr_1" }) };
});

vi.mock("./item-meeting-audio.tsx", async () => {
	const { useEffect, useImperativeHandle } = await import("react");
	return {
		MeetingAudio({ ref }: { ref: Ref<{ seekTo: (ms: number) => void }> }) {
			useEffect(() => {
				audioState.mounts += 1;
				return () => {
					audioState.unmounts += 1;
				};
			}, []);
			useImperativeHandle(ref, () => ({
				seekTo: (ms: number) => audioState.seekTo(ms),
			}));
			return <div data-testid="meeting-audio" />;
		},
	};
});

const i18n = createI18n("zh-CN");
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
let audioContextCalls = 0;
let scrolledSources: string[] = [];

function MockAudioContext() {
	audioContextCalls += 1;
}

function makeMeeting(overrides: Partial<MeetingRecord> = {}): MeetingRecord {
	const text = [
		"00:02:08.000–00:02:09.000 第1段说话人1：先同步一下背景。",
		"00:02:10.000–00:02:13.000 第1段说话人1：确认下周上线。",
	].join("\n");
	return {
		id: "mtg_01ARZ3NDEKTSV4RRFFQ69G5FAV",
		clientRecordingId: "local_1",
		conversationId: "cnv_1",
		title: "周会",
		sourceState: "ended",
		startedAt: 0,
		endedAt: 180_000,
		durationMs: 180_000,
		uploadedDurationMs: 180_000,
		status: "completed",
		segments: [{ index: 0, durationMs: 180_000, byteLength: 1024, uploaded: true }],
		batches: [
			{
				index: 0,
				firstSegment: 0,
				lastSegment: 0,
				state: "completed",
				text,
				errorCode: null,
			},
		],
		transcript: text,
		progress: { completedBatches: 1, totalBatches: 1, percent: 100 },
		summary: "会议纪要",
		summaryRunId: null,
		resultMessageId: null,
		failedStage: null,
		errorCode: null,
		...overrides,
	};
}

function renderReading(meeting: MeetingRecord, anchorRequest?: { source?: string; startMs?: number }) {
	return render(
		<I18nextProvider i18n={i18n}>
			<MeetingReading
				meeting={meeting}
				mode="original"
				source={null}
				onRead={vi.fn()}
				{...(anchorRequest ? { anchorRequest } : {})}
			/>
		</I18nextProvider>,
	);
}

beforeEach(() => {
	audioState.mounts = 0;
	audioState.unmounts = 0;
	audioState.seekTo.mockClear();
	audioContextCalls = 0;
	scrolledSources = [];
	vi.stubGlobal("AudioContext", MockAudioContext);
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		callback(0);
		return 1;
	});
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	if (!globalThis.CSS?.escape) {
		vi.stubGlobal("CSS", { escape: (value: string) => value });
	}
	Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
		configurable: true,
		value: function scrollIntoView(this: HTMLElement) {
			const source = this.dataset.recordingSource;
			if (source) scrolledSources.push(source);
		},
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	if (originalScrollIntoView) {
		Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScrollIntoView);
	} else {
		delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
	}
});

test("seeks once to exact sentence start 130000 inside merged paragraph without auto-playing", () => {
	const meeting = makeMeeting();
	const request = { startMs: 130_000 };
	const view = renderReading(meeting, request);

	expect(audioState.seekTo).toHaveBeenCalledTimes(1);
	expect(audioState.seekTo).toHaveBeenCalledWith(130_000);
	expect(audioContextCalls).toBe(0);
	expect(scrolledSources).toEqual(["batch-0"]);

	view.rerender(
		<I18nextProvider i18n={i18n}>
			<MeetingReading meeting={{ ...meeting }} mode="original" source={null} onRead={vi.fn()} anchorRequest={request} />
		</I18nextProvider>,
	);

	expect(audioState.seekTo).toHaveBeenCalledTimes(1);
	expect(audioState.mounts).toBe(1);
	expect(audioContextCalls).toBe(0);
});

test("reopening the same sentence start remounts audio and seeks once per request", () => {
	const meeting = makeMeeting();
	const first = renderReading(meeting, { startMs: 130_000 });
	expect(audioState.mounts).toBe(1);
	expect(audioState.unmounts).toBe(0);
	expect(audioState.seekTo).toHaveBeenCalledTimes(1);

	first.rerender(
		<I18nextProvider i18n={i18n}>
			<MeetingReading
				meeting={meeting}
				mode="original"
				source={null}
				onRead={vi.fn()}
				anchorRequest={{ startMs: 130_000 }}
			/>
		</I18nextProvider>,
	);

	expect(audioState.mounts).toBe(2);
	expect(audioState.unmounts).toBe(1);
	expect(audioState.seekTo).toHaveBeenCalledTimes(2);
	expect(audioState.seekTo).toHaveBeenLastCalledWith(130_000);
	expect(audioContextCalls).toBe(0);

	first.unmount();
	renderReading(meeting, { startMs: 130_000 });

	expect(audioState.mounts).toBe(3);
	expect(audioState.unmounts).toBe(2);
	expect(audioState.seekTo).toHaveBeenCalledTimes(3);
	expect(audioContextCalls).toBe(0);
});

test("targets the exact section when identical sentence text repeats at different timestamps", () => {
	const meeting = makeMeeting({
		segments: [
			{ index: 0, durationMs: 90_000, byteLength: 512, uploaded: true },
			{ index: 1, durationMs: 90_000, byteLength: 512, uploaded: true },
		],
		batches: [
			{
				index: 0,
				firstSegment: 0,
				lastSegment: 0,
				state: "completed",
				text: "00:01:00.000–00:01:02.000 第1段说话人1：确认下周上线。",
				errorCode: null,
			},
			{
				index: 1,
				firstSegment: 1,
				lastSegment: 1,
				state: "completed",
				text: "00:02:10.000–00:02:13.000 第2段说话人1：确认下周上线。",
				errorCode: null,
			},
		],
		transcript: [
			"00:01:00.000–00:01:02.000 第1段说话人1：确认下周上线。",
			"00:02:10.000–00:02:13.000 第2段说话人1：确认下周上线。",
		].join("\n"),
	});

	renderReading(meeting, { startMs: 130_000 });

	expect(audioState.seekTo).toHaveBeenCalledTimes(1);
	expect(audioState.seekTo).toHaveBeenCalledWith(130_000);
	expect(scrolledSources).toEqual(["batch-1"]);
	expect(audioContextCalls).toBe(0);
});

test("shows unavailable state and does not seek when sentence start is missing within duration", () => {
	const cases: Array<{ label: string; meeting: MeetingRecord; startMs: number }> = [
		{ label: "mid-sentence", meeting: makeMeeting(), startMs: 130_500 },
		{ label: "silence gap", meeting: makeMeeting(), startMs: 129_500 },
		{
			label: "deleted sentence",
			meeting: makeMeeting({
				batches: [
					{
						index: 0,
						firstSegment: 0,
						lastSegment: 0,
						state: "completed",
						text: "00:02:08.000–00:02:09.000 第1段说话人1：只保留了上一句。",
						errorCode: null,
					},
				],
				transcript: "00:02:08.000–00:02:09.000 第1段说话人1：只保留了上一句。",
			}),
			startMs: 130_000,
		},
		{
			label: "untimed text",
			meeting: makeMeeting({
				batches: [
					{
						index: 0,
						firstSegment: 0,
						lastSegment: 0,
						state: "completed",
						text: "没有时间戳的转写内容。",
						errorCode: null,
					},
				],
				transcript: "没有时间戳的转写内容。",
			}),
			startMs: 130_000,
		},
	];

	for (const { label, meeting, startMs } of cases) {
		const view = renderReading(meeting, { startMs });
		expect(screen.getByRole("status"), label).toHaveTextContent("这段音频在当前设备上不可用");
		expect(screen.queryByTestId("meeting-audio"), label).not.toBeInTheDocument();
		expect(screen.queryByText("只保留了上一句。"), label).not.toBeInTheDocument();
		expect(screen.queryByText("没有时间戳的转写内容。"), label).not.toBeInTheDocument();
		expect(audioState.seekTo, label).not.toHaveBeenCalled();
		view.unmount();
	}
});

test("checks exact sentence starts against fallback transcript when batches are empty", () => {
	const fallbackMeeting = makeMeeting({
		batches: [],
		transcript: "00:02:10.000–00:02:13.000 第1段说话人1：来自全文回退。",
	});

	const valid = renderReading(fallbackMeeting, { startMs: 130_000 });
	expect(audioState.seekTo).toHaveBeenCalledTimes(1);
	expect(audioState.seekTo).toHaveBeenCalledWith(130_000);
	expect(audioContextCalls).toBe(0);
	valid.unmount();

	audioState.seekTo.mockClear();
	renderReading(fallbackMeeting, { startMs: 130_500 });
	expect(screen.getByRole("status")).toHaveTextContent("这段音频在当前设备上不可用");
	expect(screen.queryByText("来自全文回退。")).not.toBeInTheDocument();
	expect(audioState.seekTo).not.toHaveBeenCalled();
});
