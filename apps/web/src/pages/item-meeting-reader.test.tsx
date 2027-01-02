// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { MeetingRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { Ref } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AskMainBotProvider } from "../app/ask-main-bot.tsx";
import { recordingSentenceHash } from "../app/product-links.ts";
import { defaultMeetingReadingMode, MeetingReading } from "./item-meeting-reader.tsx";

const audioState = vi.hoisted(() => ({
	owner: { id: "usr_1" } as { id: string } | undefined,
	save: vi.fn(),
	mounts: 0,
	unmounts: 0,
	seekTo: vi.fn(),
}));

vi.mock("../app/conversation-path.ts", async (original) => ({
	...(await original<typeof import("../app/conversation-path.ts")>()),
	PEOPLE_ENABLED: true,
}));

vi.mock("@yonder/ui-data", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@yonder/ui-data")>();
	return {
		...actual,
		usePerson: () => audioState.owner,
		useMeetingSpeaker: () => ({ mutate: audioState.save }),
		useMeetingAudience: () => ({ data: undefined }),
		usePeopleDirectory: () => ({ data: { people: [] } }),
		useEntityProfile: () => ({ data: undefined }),
		useContacts: () => ({
			data: {
				items: [
					{ kind: "person", id: "mem_2", displayName: "小林", handle: "xiaolin" },
					{ kind: "bot", id: "bot_2", displayName: "助理", handle: "assistant" },
					{ kind: "person", id: "usr_1", displayName: "自己", handle: "owner" },
				],
			},
		}),
	};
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

function renderReading(
	meeting: MeetingRecord,
	anchorRequest?: { source?: string; startMs?: number; version?: string },
) {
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
	audioState.owner = { id: "usr_1" };
	audioState.mounts = 0;
	audioState.unmounts = 0;
	audioState.seekTo.mockClear();
	audioState.save.mockClear();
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
		expect(screen.getByRole("status"), label).toHaveTextContent("在转写中找不到引用的原句");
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
	audioState.save.mockClear();
	renderReading(fallbackMeeting, { startMs: 130_500 });
	expect(screen.getByRole("status")).toHaveTextContent("在转写中找不到引用的原句");
	expect(screen.queryByText("来自全文回退。")).not.toBeInTheDocument();
	expect(audioState.seekTo).not.toHaveBeenCalled();
});

test("quotation is contextual and uses the selected occurrence even for repeated words", () => {
	const ask = vi.fn();
	const meeting = makeMeeting({
		batches: [],
		transcript: "00:02:08.000–00:02:09.000 第1段说话人1：西门。\n00:02:10.000–00:02:13.000 第1段说话人1：西门。",
	});
	render(
		<I18nextProvider i18n={i18n}>
			<AskMainBotProvider value={ask}>
				<MeetingReading meeting={meeting} mode="original" source={null} onRead={vi.fn()} people={<div>相关人物</div>} />
			</AskMainBotProvider>
		</I18nextProvider>,
	);
	const p = screen.getByText("西门。 西门。");
	expect(screen.queryByText("引用")).toBeNull();
	expect(screen.queryByText("纪要已完成")).toBeNull();
	expect(p.compareDocumentPosition(screen.getByText("相关人物")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	const range = document.createRange();
	range.setStart(p.firstChild ?? p, 4);
	range.setEnd(p.firstChild ?? p, 6);
	window.getSelection()?.removeAllRanges();
	window.getSelection()?.addRange(range);
	fireEvent.contextMenu(p);
	fireEvent.click(screen.getByRole("menuitem", { name: "引用 02:10 到主聊天" }));
	expect(ask).toHaveBeenCalledWith(
		{
			text: "西门",
			href: `https://yonderbot.net/open/recording/${meeting.id}/130000?v=${recordingSentenceHash("西门。")}`,
			title: "02:10",
		},
		true,
	);
	window.getSelection()?.removeAllRanges();
});

test("rejects drifted recording anchor when final transcript changed content at the same timestamp", () => {
	const meeting = makeMeeting({
		batches: [],
		transcript: "00:02:10.000–00:02:13.000 第1段说话人1：终稿已经改写成别的内容。",
	});

	const matched = renderReading(meeting, {
		startMs: 130_000,
		version: recordingSentenceHash("终稿已经改写成别的内容。"),
	});
	expect(audioState.seekTo).toHaveBeenCalledWith(130_000);
	matched.unmount();

	audioState.seekTo.mockClear();
	audioState.save.mockClear();
	renderReading(meeting, {
		startMs: 130_000,
		version: recordingSentenceHash("原来的草稿原句。"),
	});
	expect(screen.getByRole("status")).toHaveTextContent("在转写中找不到引用的原句");
	expect(screen.queryByText("终稿已经改写成别的内容。")).not.toBeInTheDocument();
	expect(audioState.seekTo).not.toHaveBeenCalled();
});

test("offers manual retry on failed recording and requires confirmation checkbox on unknown recording", async () => {
	const onRetry = vi.fn(async () => undefined);
	const failed = makeMeeting({
		status: "failed",
		failedStage: "transcription",
		errorCode: "meeting_final_asr_staging_interrupted",
	});
	const view = render(
		<I18nextProvider i18n={i18n}>
			<MeetingReading meeting={failed} mode="original" source={null} onRead={vi.fn()} onRetry={onRetry} />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "重试" }));
	expect(onRetry).toHaveBeenCalledWith(false);

	onRetry.mockClear();
	const unknown = makeMeeting({ status: "unknown" });
	view.rerender(
		<I18nextProvider i18n={i18n}>
			<MeetingReading meeting={unknown} mode="original" source={null} onRead={vi.fn()} onRetry={onRetry} />
		</I18nextProvider>,
	);
	const retryButton = screen.getByRole("button", { name: "重试" });
	expect(retryButton).toBeDisabled();
	fireEvent.click(screen.getByRole("checkbox"));
	expect(retryButton).not.toBeDisabled();
	fireEvent.click(retryButton);
	expect(onRetry).toHaveBeenCalledWith(true);
});

test("same-time tracks never seek the primary audio for ambiguous or secondary references", () => {
	const meeting = makeMeeting();
	meeting.transcript += "\n00:02:10.000–00:02:13.000 第1段说话人2：[Aux] 乙";
	const startMs = 130_000;
	const legacy = renderReading(meeting, { startMs });
	expect.soft(legacy.container).toHaveTextContent("在转写中找不到引用的原句");
	legacy.unmount();
	const auxiliary = renderReading(meeting, { startMs, version: recordingSentenceHash("[Aux] 乙") });
	expect.soft(auxiliary.container).toHaveTextContent("[Aux] 乙");
	expect(auxiliary.container.querySelector("time")).toHaveTextContent("02:10");
	expect(screen.getByRole("status").textContent).toBe(i18n.t("meetingRecorder.archiveAudioUnavailable"));
	expect(auxiliary.container).not.toHaveTextContent("确认下周上线。");
	auxiliary.unmount();
	expect(audioState.mounts).toBe(0);
	expect(audioState.seekTo).not.toHaveBeenCalled();
	expect(scrolledSources).toEqual([]);
	renderReading(meeting, { startMs, version: recordingSentenceHash("确认下周上线。") });
	expect(audioState.seekTo).toHaveBeenCalledWith(startMs);
	expect(scrolledSources).toEqual(["batch-0"]);
});

test("a stale primary batch cannot restore a superseded sentence", () => {
	const meeting = makeMeeting();
	meeting.transcript = meeting.transcript.replace("确认下周上线。", "改到下月。");
	const view = renderReading(meeting, { startMs: 130_000, version: recordingSentenceHash("确认下周上线。") });
	expect(view.container).toHaveTextContent("在转写中找不到引用的原句");
	expect(audioState.seekTo).not.toHaveBeenCalled();
});

test("a transcript-only device-labelled sentence has no known primary audio", () => {
	const meeting = makeMeeting({ batches: [], transcript: "00:02:10.000–00:02:13.000 归属待确认：[Aux] 乙" });
	const view = renderReading(meeting, { startMs: 130_000 });
	expect(view.container).toHaveTextContent("[Aux] 乙");
	expect(audioState.mounts).toBe(0);
	expect(audioState.seekTo).not.toHaveBeenCalled();
});

test("expired audio does not seek from an unversioned link at the start of the recording", () => {
	const meeting = makeMeeting({
		audioRetained: false,
		batches: [],
		transcript: "00:00:00.000–00:00:02.000 归属待确认：开头这一句。",
	});
	const view = renderReading(meeting, { startMs: 0 });
	expect(view.container.querySelector("time")?.textContent).toBe("00:00");
	expect(screen.getByText("开头这一句。")).toBeVisible();
	expect(audioState.seekTo).not.toHaveBeenCalled();
});

test.each([
	["expired audio", { audioRetained: false }],
	["missing segments", { segments: [] }],
	["past the last segment", { segments: [{ index: 0, durationMs: 120_000, byteLength: 1024, uploaded: true }] }],
	["at the playback end", { segments: [{ index: 0, durationMs: 130_000, byteLength: 1024, uploaded: true }] }],
] satisfies [string, Partial<MeetingRecord>][])("keeps the exact sentence and time for %s", (_, overrides) => {
	const words = "嗯，我  我们是   下周上线。";
	const meeting = makeMeeting(overrides);
	meeting.transcript = meeting.transcript.replace("确认下周上线。", words);
	for (const batch of meeting.batches) batch.text = meeting.transcript;
	const view = renderReading(meeting, { startMs: 130_000, version: recordingSentenceHash(words) });
	expect(view.container.querySelector("time")?.textContent).toBe("02:10");
	const quote = screen.getByText((_, node) => node?.tagName === "P" && node.textContent === words);
	expect(quote).toHaveClass("whitespace-pre-wrap");
	expect(screen.getByRole("status").textContent).toBe(i18n.t("meetingRecorder.archiveAudioUnavailable"));
	expect(view.container).not.toHaveTextContent("先同步一下背景。");
	expect(screen.queryByRole("button")).toBeNull();
	expect(audioState.mounts).toBe(0);
	expect(audioState.seekTo).not.toHaveBeenCalled();
	expect(scrolledSources).toEqual([]);
});

test("does not reveal a retained transcript when the current account is unavailable", () => {
	audioState.owner = undefined;
	const view = renderReading(makeMeeting({ audioRetained: false }), {
		startMs: 130_000,
		version: recordingSentenceHash("确认下周上线。"),
	});
	expect(view.container.textContent).toBe(i18n.t("meetingRecorder.sentenceUnavailable"));
	expect(audioState.mounts).toBe(0);
});

test("removes the offline quote and time when the source changes or the same version becomes ambiguous", () => {
	const meeting = makeMeeting({ audioRetained: false });
	const request = { startMs: 130_000, version: recordingSentenceHash("确认下周上线。") };
	const view = renderReading(meeting, request);
	expect(screen.getByText("确认下周上线。")).toBeVisible();
	for (const transcript of [
		meeting.transcript.replace("确认下周上线。", "原句已更正。"),
		`${meeting.transcript}\n00:02:10.000–00:02:13.000 第1段说话人2：确认下周上线。`,
		"00:02:10.001–00:02:13.000 第1段说话人1：确认下周上线。",
	]) {
		view.rerender(
			<I18nextProvider i18n={i18n}>
				<MeetingReading
					meeting={{ ...meeting, transcript }}
					mode="original"
					source={null}
					onRead={vi.fn()}
					anchorRequest={request}
				/>
			</I18nextProvider>,
		);
		expect(view.container.textContent).toBe(i18n.t("meetingRecorder.sentenceUnavailable"));
		expect(view.container.querySelector("time")).toBeNull();
	}
	expect(audioState.seekTo).not.toHaveBeenCalled();
});

test("minutes are offered only from a current completed notes view", () => {
	const view = (mode: "notes" | "original", fresh: boolean, overrides: Partial<MeetingRecord> = {}) => (
		<I18nextProvider i18n={i18n}>
			<MeetingReading
				meeting={makeMeeting(overrides)}
				mode={mode}
				canForwardMinutes={fresh}
				source={null}
				onRead={vi.fn()}
			/>
		</I18nextProvider>
	);
	const { rerender } = render(view("notes", true));
	const action = () => screen.queryByRole("button", { name: "转发纪要" });
	expect(action()).toBeVisible();
	rerender(view("original", true));
	expect(action()).toBeNull();
	rerender(view("notes", false));
	expect(action()).toBeNull();
	rerender(view("notes", true, { status: "failed" }));
	expect(action()).toBeNull();
	rerender(view("notes", true, { summary: " " }));
	expect(action()).toBeNull();
});
test("keeps the live topics while the write-up is pending and preserves the final write-up as the default", () => {
	const liveSummary = { title: "上线决议", body: "**[02:10] 发布安排**\n- 下周上线。", throughMs: 135_000 };
	const meeting = makeMeeting({
		liveSummary,
		notes: [{ id: "suggestion:1", sourceId: "primary", serverAtMs: 131_000, text: "建议先确认验收人。" }],
	});
	expect(defaultMeetingReadingMode(meeting)).toBe("notes");
	expect(defaultMeetingReadingMode({ ...meeting, summary: null })).toBe("topics");
	expect(defaultMeetingReadingMode(makeMeeting({ summary: null }))).toBe("original");
	const onRead = vi.fn();
	const view = render(
		<I18nextProvider i18n={i18n}>
			<MeetingReading meeting={meeting} mode="topics" source={null} onRead={onRead} />
		</I18nextProvider>,
	);
	expect(screen.getByText("上线决议")).toBeTruthy();
	expect(screen.getByText("建议先确认验收人。")).toBeTruthy();
	expect(screen.getByText(/已整理至.*02:15/)).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: /02:10/ }));
	expect(audioState.seekTo).toHaveBeenCalledWith(130_000);
	fireEvent.click(screen.getByRole("radio", { name: "整理稿" }));
	expect(onRead).toHaveBeenCalledWith("notes");
	view.rerender(
		<I18nextProvider i18n={i18n}>
			<MeetingReading meeting={meeting} mode="original" source={null} onRead={onRead} />
		</I18nextProvider>,
	);
	expect(screen.queryByText("建议先确认验收人。")).toBeNull();
	expect(screen.getByText(/确认下周上线/)).toBeTruthy();
});

test("legacy notes remain readable without a misleading timestamp beyond the audio", () => {
	const meeting = makeMeeting({
		notes: [{ id: "suggestion:old", sourceId: "primary", serverAtMs: 420_000, text: "回访上线效果。" }],
	});
	renderReading(meeting);
	expect(screen.getByText("回访上线效果。")).toBeTruthy();
	expect(screen.getByText("助理建议")).toBeTruthy();
	expect(screen.queryByText(/07:00/)).toBeNull();
	expect(screen.queryByRole("radio", { name: "话题" })).toBeNull();
});

test("speaker zero can be named or linked to a friend without changing the same number in another part", () => {
	renderReading(
		makeMeeting({
			batches: [],
			transcript: [
				"00:00:01.000–00:00:02.000 第1段说话人0：介绍。",
				"00:00:09.000–00:00:10.000 第2段说话人0：下一段。",
			].join("\n"),
			speakerLabels: [{ batch: "1", number: "0", name: "前一位" }],
		}),
	);
	expect(screen.getByText("前一位")).toBeTruthy();
	fireEvent.click(screen.getByText("第 2 段 · 说话人 0"));
	expect(screen.getByText(/不会通知好友/)).toBeTruthy();
	const input = screen.getByRole("textbox");
	fireEvent.change(input, { target: { value: "  小王  " } });
	fireEvent.click(screen.getByText("保存"));
	expect(audioState.save).toHaveBeenCalledWith({ batch: "2", number: "0", name: "小王" }, expect.anything());
	fireEvent.click(screen.getByRole("button", { name: "选择好友" }));
	expect(screen.queryByText("助理")).toBeNull();
	expect(screen.queryByText("自己")).toBeNull();
	fireEvent.change(input, { target: { value: "@未找到" } });
	expect(screen.getByText(/没有匹配的好友/)).toBeTruthy();
	fireEvent.change(input, { target: { value: "@林" } });
	expect(screen.queryByText("@xiaolin")).toBeNull();
	fireEvent.click(screen.getByText("小林"));
	fireEvent.click(screen.getByText("保存"));
	expect(audioState.save).toHaveBeenLastCalledWith(
		{ batch: "2", number: "0", name: "小林", memberId: "mem_2" },
		expect.anything(),
	);
});

test("unlink keeps the name while reset removes the label", () => {
	renderReading(makeMeeting({ speakerLabels: [{ batch: "1", number: "1", name: "小林", memberId: "mem_2" }] }));
	fireEvent.click(screen.getByText("@小林"));
	fireEvent.click(screen.getByText("解除关联"));
	fireEvent.click(screen.getByText("保存"));
	expect(audioState.save).toHaveBeenCalledWith({ batch: "1", number: "1", name: "小林" }, expect.anything());
	fireEvent.click(screen.getByText("恢复编号"));
	expect(audioState.save).toHaveBeenLastCalledWith({ batch: "1", number: "1", name: "" }, expect.anything());
});

test("report renders Markdown safely and copies its original source", async () => {
	const summary = "## 议题\n\n**决定**\n\n- 复核\n- 交付\n\n<img src='bad'>\n";
	const writeText = vi.fn().mockResolvedValue(undefined);
	vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
	const { container } = render(
		<I18nextProvider i18n={i18n}>
			<MeetingReading meeting={makeMeeting({ summary })} mode="notes" source={null} onRead={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("heading", { name: "议题" })).toBeTruthy();
	expect(screen.getAllByRole("listitem")).toHaveLength(2);
	expect(container.querySelector("img")).toBeNull();
	fireEvent.click(screen.getByText("复制 Markdown"));
	expect(await screen.findByText("已复制")).toBeTruthy();
	expect(writeText).toHaveBeenCalledWith(summary);
});

test("short fillers keep time, an edit button and explicit speaker names", () => {
	renderReading(
		makeMeeting({
			batches: [],
			transcript: [
				"00:00:01.000–00:00:02.100 第1段说话人1：哦。",
				"00:00:02.100–00:00:03.000 第1段说话人2：呃。",
				"00:00:03.000–00:00:04.000 第1段说话人3：没问题。",
			].join("\n"),
			speakerLabels: [{ batch: "1", number: "2", name: "小林" }],
		}),
	);
	expect(screen.getByText("哦。")).toBeTruthy();
	expect(screen.getByText("00:01")).toBeTruthy();
	expect(screen.queryByText("说话人 1")).toBeNull();
	expect(screen.getByText("小林")).toBeTruthy();
	expect(screen.getByText("说话人 3")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "编辑说话人 1" }));
	expect(screen.getByRole("textbox")).toBeTruthy();
});

test("an expired cloud recording still offers the original local player and keeps the transcript", () => {
	const view = renderReading(makeMeeting({ mediaRetention: "expired", audioRetained: false }));
	expect(view.container).toHaveTextContent(i18n.t("meetingRecorder.mediaExpired"));
	expect(audioState.mounts).toBe(1);
	expect(view.container).toHaveTextContent("确认下周上线。");
});
