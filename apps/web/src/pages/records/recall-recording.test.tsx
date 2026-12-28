// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MeetingRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { Ref } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { RecallRecording } from "./recall-recording.tsx";

const state = vi.hoisted(() => ({ meeting: undefined as MeetingRecord | undefined, seek: vi.fn() }));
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
			useImperativeHandle(ref, () => ({ seekTo: state.seek }));
			return <div data-testid="audio" />;
		},
	};
});
const i18n = createI18n("zh-CN");
function openMeeting(overrides: Partial<MeetingRecord>) {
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
			<RecallRecording id="m" onOpen={vi.fn()} action={<button type="button">记下</button>} />
		</I18nextProvider>,
	);
}
afterEach(() => {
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
