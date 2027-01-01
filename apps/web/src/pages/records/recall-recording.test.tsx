// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MeetingRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RecallRecording } from "./recall-recording.tsx";

const state = vi.hoisted(() => ({ meeting: undefined as MeetingRecord | undefined }));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useApi: () => ({}),
	useMeeting: () => ({ data: state.meeting, isFetchedAfterMount: true }),
	usePerson: () => ({ id: "me" }),
}));
vi.mock("./records-api.ts", () => ({ useRecords: () => ({ records: [] }) }));
vi.mock("../message-content.tsx", () => ({ MessageContent: ({ body }: { body: string }) => <p>{body}</p> }));
const slider = () => screen.getByRole("slider") as HTMLInputElement;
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
			<div data-frame-scroll>
				<RecallRecording id="m" search={search} onOpen={vi.fn()} />
			</div>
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
	cleanup();
});
test("archive topics, the progress bar and transcript share one in-place player", () => {
	openMeeting({ liveSummary: { title: "准备行程", body: "**[00:05] 时间**\n- 周一出发", throughMs: 12000 } });
	expect(screen.getByText("周一出发")).toBeTruthy();
	expect(screen.queryByText("周会整理稿")).toBeNull();
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.queryByRole("button", { name: "加入常看" })).toBeNull();
	const player = slider();
	fireEvent.click(screen.getByRole("button", { name: "00:05" }));
	expect(player.valueAsNumber).toBe(5000);
	expect(screen.queryByRole("button", { name: "放大" })).toBeNull();
	fireEvent.keyDown(player, { key: "ArrowRight" });
	expect(player.valueAsNumber).toBe(10000);
	expect(screen.getByText("周一出发")).toBeTruthy();
	fireEvent.click(screen.getByRole("radio", { name: "整理稿" }));
	expect(screen.getByText("周会整理稿")).toBeTruthy();
	fireEvent.click(screen.getByRole("radio", { name: "原文" }));
	expect(screen.getByText("下周一起出发。")).toBeTruthy();
	expect(slider()).toBe(player);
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
test("scrubbing keeps the write-up until tapping the time reveals the corresponding paragraph", async () => {
	openMeeting({ batches: [], transcript });
	const player = slider();
	fireEvent.change(player, { target: { value: "30000" } });
	expect(screen.getByText("周会整理稿")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: /00:30 · 原文/ }));
	await waitFor(() => expect(scrolled).toHaveBeenCalledWith("25500"));
	expect(slider()).toBe(player);
	expect(screen.getByText("下周的项目安排。").closest("[data-recall-target]")).toHaveAttribute(
		"data-recall-target",
		"cue",
	);
});
test("the original tab can follow a topic the owner just played or paused", async () => {
	openMeeting({ batches: [], transcript });
	fireEvent.change(slider(), { target: { value: "34000" } });
	fireEvent.click(screen.getByRole("radio", { name: "原文" }));
	await waitFor(() => expect(scrolled).toHaveBeenCalledWith("32000"));
	expect(slider().valueAsNumber).toBe(34000);
	fireEvent.keyDown(slider(), { key: "ArrowLeft" });
	await waitFor(() => expect(scrolled).toHaveBeenCalledWith("25500"));
});
test("search opens the first matching paragraph without autoplay, preserving its precise time link", async () => {
	openMeeting({ batches: [], transcript }, "项目安排");
	await waitFor(() => expect(scrolled).toHaveBeenCalledWith("25500"));
	expect(slider().valueAsNumber).toBe(0);
	expect(screen.getByText("下周的项目安排。").closest("[data-recall-target]")).toHaveAttribute(
		"data-recall-target",
		"search",
	);
	fireEvent.click(screen.getByRole("button", { name: /跳到录音的 .*00:25/ }));
	expect(slider().valueAsNumber).toBe(25500);
});
test("a title-only search never jumps to unrelated speech", () => {
	openMeeting({ batches: [], transcript }, "周会");
	expect(screen.getByText("周会整理稿")).toBeTruthy();
	expect(scrolled).not.toHaveBeenCalled();
	expect(slider().valueAsNumber).toBe(0);
});

test("related notes show a short preview and still open the full entry at its timestamp", async () => {
	openMeeting({
		notes: Array.from({ length: 6 }, (_, i) => ({
			id: String(i),
			sourceId: "primary",
			serverAtMs: (i + 1) * 1000,
			text: `随手记${i + 1}`,
		})),
	});
	fireEvent.click(screen.getByText(/录音关联/));
	expect(screen.queryByText("随手记6")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "查看全部" }));
	fireEvent.click(screen.getByText("随手记6"));
	expect(slider().valueAsNumber).toBe(6000);
	await waitFor(() => expect(document.activeElement).toHaveAttribute("data-recording-source", "note-5"));
});

test("the heading spans the actual clock interval while the player excludes paused time", () => {
	const startedAt = new Date(2025, 3, 3, 18, 27).getTime();
	const endedAt = new Date(2025, 3, 3, 20, 46).getTime();
	const durationMs = 135 * 60_000;
	openMeeting({
		startedAt,
		endedAt,
		durationMs,
		segments: [{ index: 0, durationMs, byteLength: 128, uploaded: true }],
	});
	expect(screen.getByText("18:27–20:46")).toBeTruthy();
	expect(slider().max).toBe(String(durationMs));
});
test("a recording ending on a different local date names that day", () => {
	openMeeting({ startedAt: new Date(2025, 11, 31, 23, 57).getTime(), endedAt: new Date(2026, 0, 1, 0, 10).getTime() });
	expect(screen.getByText(/23:57.*2026.*00:10/)).toBeTruthy();
});
test("an absent or unconfirmed end cannot be inferred from audio duration", () => {
	openMeeting({ startedAt: new Date(2025, 3, 3, 18, 27).getTime(), endedAt: 0 });
	expect(screen.getByText("18:27")).toBeTruthy();
	expect(screen.queryByText(/18:27–/)).toBeNull();
});

test.each([true, false])(
	"the same mode switcher returns on upward scroll, with retained audio: %s",
	(audioRetained) => {
		openMeeting({ audioRetained });
		const modes = screen.getByRole("radiogroup");
		const doc = modes.closest("article") as HTMLElement;
		const frame = doc.closest("[data-frame-scroll]") as HTMLElement;
		Object.defineProperty(frame, "scrollHeight", { value: 900 });
		Object.defineProperty(frame, "clientHeight", { value: 400 });
		const move = (scrollTop: number) => fireEvent.scroll(frame, { target: { scrollTop } });
		move(520);
		move(499);
		expect(doc).not.toHaveAttribute("data-scroll-up");
		move(494);
		move(486);
		expect(doc).toHaveAttribute("data-scroll-up");
		move(492);
		expect(doc).toHaveAttribute("data-scroll-up");
		move(500);
		expect(doc).not.toHaveAttribute("data-scroll-up");
		move(460);
		fireEvent.click(screen.getByRole("radio", { name: "原文" }));
		expect(frame.scrollTop).toBe(0);
		move(300);
		move(260);
		fireEvent.keyDown(modes, { key: "ArrowRight" });
		expect(screen.getByText("周会整理稿")).toBeTruthy();
		expect(frame.scrollTop).toBe(0);
		move(0);
		expect(doc).not.toHaveAttribute("data-scroll-up");
		expect(screen.getByRole("radiogroup")).toBe(modes);
	},
);
