// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MeetingRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { Ref } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RecallRecording } from "./recall-recording.tsx";

const state = vi.hoisted(() => ({ meeting: undefined as MeetingRecord | undefined, seek: vi.fn(), ms: 0 }));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useMeeting: () => ({ data: state.meeting, isFetchedAfterMount: true }),
	usePerson: () => ({ id: "me" }),
}));
vi.mock("./records-api.ts", () => ({ useRecords: () => ({ records: [] }) }));
vi.mock("../message-content.tsx", () => ({ MessageContent: ({ body }: { body: string }) => <p>{body}</p> }));
vi.mock("../item-meeting-audio.tsx", async () => {
	const { useImperativeHandle } = await import("react");
	return {
		MeetingAudio({ ref }: { ref: Ref<{ seekTo: (ms: number) => void }> }) {
			useImperativeHandle(ref, () => ({ seekTo: state.seek, position: () => state.ms }));
			return <div data-testid="audio" />;
		},
	};
});
const i18n = createI18n("zh-CN");
function openMeeting(overrides: Partial<MeetingRecord>, search?: string) {
	const text = "00:00:05.000–00:00:09.000 第1段说话人1：下周一起出发。";
	state.meeting = {
		id: "m",
		title: "周会",
		startedAt: 0,
		endedAt: 60000,
		status: "completed",
		durationMs: 60000,
		segments: [{ index: 0, durationMs: 60000, byteLength: 128, uploaded: true }],
		batches: [{ index: 0, firstSegment: 0, lastSegment: 0, state: "completed", text, errorCode: null }],
		transcript: text,
		summary: "周会整理稿",
		...overrides,
	} as MeetingRecord;
	render(
		<I18nextProvider i18n={i18n}>
			<RecallRecording id="m" search={search} onOpen={vi.fn()} action={<button type="button">记下</button>} />
		</I18nextProvider>,
	);
}
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
const scrolled = vi.fn();
beforeEach(() => {
	Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
		configurable: true,
		value: function (this: HTMLElement) {
			scrolled(this.dataset.recordingAt);
		},
	});
});
afterEach(() => {
	if (originalScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll);
	else delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
	scrolled.mockReset();
	state.ms = 0;
	cleanup();
	state.seek.mockReset();
});
test("archive topics, the zoom ruler and transcript share one in-place player", () => {
	openMeeting({ liveSummary: { title: "准备行程", body: "**[00:05] 时间**\n- 周一出发", throughMs: 12000 } });
	expect(screen.getByText("周一出发")).toBeTruthy();
	expect(screen.queryByText("周会整理稿")).toBeNull();
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.getByRole("button", { name: "记下" })).toBeTruthy();
	const player = screen.getByTestId("audio");
	fireEvent.click(screen.getByRole("button", { name: "00:05" }));
	expect(state.seek).toHaveBeenCalledWith(5000);
	fireEvent.click(screen.getByRole("button", { name: "放大" }));
	expect(screen.getByText("2×")).toBeTruthy();
	fireEvent.click(screen.getByRole("radio", { name: "整理稿" }));
	expect(screen.getByText("周会整理稿")).toBeTruthy();
	fireEvent.click(screen.getByRole("radio", { name: "原文" }));
	expect(screen.getByText("下周一起出发。")).toBeTruthy();
	expect(screen.getByTestId("audio")).toBe(player);
	expect(screen.getByText("2×")).toBeTruthy();
});
test("older recordings keep their original and write-up, without inferred topics", () => {
	openMeeting({});
	expect(screen.queryByRole("radio", { name: "话题" })).toBeNull();
	expect(screen.getByText("周会整理稿")).toBeTruthy();
	fireEvent.click(screen.getByRole("radio", { name: "原文" }));
	expect(screen.getByText("下周一起出发。")).toBeTruthy();
});

const transcript = [
	"00:00:04.000–00:00:09.000 第1段说话人1：先回顾上周。",
	"00:00:25.500–00:00:31.000 第1段说话人1：下周的项目安排。",
	"00:00:32.000–00:00:37.000 第1段说话人2：第二处项目安排。",
].join("\n");
test("a tick seeks exactly, revealing the last paragraph that has already started", async () => {
	openMeeting({ batches: [], transcript });
	const player = screen.getByTestId("audio");
	fireEvent.click(screen.getByRole("button", { name: "00:30" }));
	expect(state.seek).toHaveBeenCalledWith(30000);
	await waitFor(() => expect(scrolled).toHaveBeenCalledWith("25500"));
	expect(screen.getByTestId("audio")).toBe(player);
	expect(screen.getByText("下周的项目安排。").closest("[data-recall-target]")).toHaveAttribute(
		"data-recall-target",
		"cue",
	);
});
test("the original tab can follow a topic the owner just played or paused", async () => {
	openMeeting({ batches: [], transcript });
	state.ms = 34000;
	fireEvent.click(screen.getByRole("radio", { name: "原文" }));
	await waitFor(() => expect(scrolled).toHaveBeenCalledWith("32000"));
	expect(state.seek).not.toHaveBeenCalled();
});
test("search opens the first matching paragraph without autoplay, preserving its precise time link", async () => {
	openMeeting({ batches: [], transcript }, "项目安排");
	await waitFor(() => expect(scrolled).toHaveBeenCalledWith("25500"));
	expect(state.seek).not.toHaveBeenCalled();
	expect(screen.getByText("下周的项目安排。").closest("[data-recall-target]")).toHaveAttribute(
		"data-recall-target",
		"search",
	);
	fireEvent.click(screen.getByRole("button", { name: /跳到录音的 .*00:25/ }));
	expect(state.seek).toHaveBeenCalledWith(25500);
});
test("a title-only search never jumps to unrelated speech", () => {
	openMeeting({ batches: [], transcript }, "周会");
	expect(screen.getByText("周会整理稿")).toBeTruthy();
	expect(scrolled).not.toHaveBeenCalled();
	expect(state.seek).not.toHaveBeenCalled();
});
