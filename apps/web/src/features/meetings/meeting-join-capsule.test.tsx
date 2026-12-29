// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import type { MeetingLiveCurrent } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MeetingJoinCapsule, MeetingJoinPanel } from "./meeting-join-panel.tsx";

vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useApi: () => ({}),
	useDataQueryClient: () => ({}),
	useMessages: () => ({}),
}));

const scene: MeetingLiveCurrent = {
	meetingId: "live",
	conversationId: "room",
	title: "",
	photos: [],
	clips: [],
	transcript: "",
	pausedBy: null,
	endedBy: null,
	captureState: "recording",
	startedAtMs: Date.now() - 83000,
	sources: [
		{
			id: "primary",
			deviceId: "fixture",
			joinedAt: 1,
			clockOffsetMs: 0,
			role: "primary_audio",
			deviceName: "Mac",
			leftAt: null,
		},
	],
};
const i18n = createI18n("zh-CN");
test("an observer sees the source and a backup shows its own duration, including zero", () => {
	const view = (backupDurationMs?: number) => (
		<I18nextProvider i18n={i18n}>
			<MeetingJoinCapsule backupDurationMs={backupDurationMs} scene={scene} capsuleRef={null} onOpen={vi.fn()} />
		</I18nextProvider>
	);
	const { rerender } = render(view());
	expect(screen.getByRole("button", { name: "展开录音", description: "录音笔记 · Mac" })).toBeVisible();
	expect(document.querySelector("output")).toBeNull();
	expect(screen.queryByText("正在听")).toBeNull();
	rerender(view(0));
	expect(screen.getByText("正在听")).toBeInTheDocument();
	expect(document.querySelector("output")).toHaveTextContent("00:00");
	rerender(view(5300));
	expect(document.querySelector("output")).toHaveTextContent("00:05");
});

function observer(live: MeetingLiveCurrent, offline = false) {
	return (
		<I18nextProvider i18n={i18n}>
			<MeetingJoinCapsule scene={live} offline={offline} capsuleRef={null} onOpen={vi.fn()} />
			<MeetingJoinPanel scene={live} offline={offline} onEndRequest={vi.fn()} />
		</I18nextProvider>
	);
}

test("an observer never sees a microphone indicator when the primary pauses, leaves, or the viewer goes offline", () => {
	const { rerender, container } = render(observer(scene));
	for (const [view, status] of [
		[observer({ ...scene, captureState: "paused" }), "已暂停"],
		[observer({ ...scene, sources: scene.sources.map((source) => ({ ...source, leftAt: 1000 })) }), "已断开"],
		[observer(scene, true), "本机离线"],
	] as const) {
		rerender(view);
		expect(screen.getByRole("button", { name: "展开录音" })).toHaveTextContent(status);
		expect(container.querySelector("header")).toHaveTextContent(status);
		expect(container.querySelector(".meeting-recording-status, .meeting-recording-dot, output")).toBeNull();
		expect(screen.queryByText("正在听")).toBeNull();
	}
	rerender(observer(scene));
	expect(container.querySelector("header")).toHaveTextContent("Mac 正在录音");
});

test("the observer preserves identical finalized lines from distinct captions while legacy echoes collapse", () => {
	const line = "00:00:02.000–00:00:04.000 归属待确认：周五下午三点。";
	const snapshot = { ...scene, transcript: `${line}\n${line}` };
	const { rerender, container } = render(observer(snapshot));
	expect(container.textContent?.match(/周五下午三点。/gu)).toHaveLength(1);
	rerender(observer({ ...snapshot, recentCaptionIds: ["mic", "remote"] }));
	expect(container.textContent?.match(/周五下午三点。/gu)).toHaveLength(2);
});

test("the observer sees the last timed sentence end, not a wall clock or an untimed caption", () => {
	const { rerender, container } = render(observer({ ...scene, transcript: "没有时间的文字" }));
	expect(container.querySelector("header")).not.toHaveTextContent("转写至");
	const transcript = "00:00:02.000–00:00:04.000 归属待确认：第一句";
	rerender(observer({ ...scene, transcript }));
	expect(container.querySelector("header")).toHaveTextContent("Mac 正在录音 · 转写至 00:04");
	rerender(
		observer({ ...scene, transcript: `${transcript}\n00:02:11.000–00:02:13.500 归属待确认：第二句\n没有时间的文字` }),
	);
	expect(container.querySelector("header")).toHaveTextContent("Mac 正在录音 · 转写至 02:13");
	expect(container.querySelector("output")).toBeNull();
});

test("a later local backup displays only its recorded audio duration in the panel", () => {
	render(
		<I18nextProvider i18n={i18n}>
			<MeetingJoinPanel
				scene={scene}
				offline={false}
				onEndRequest={vi.fn()}
				backup={{
					starting: null,
					start: vi.fn(),
					stop: vi.fn(),
					active: {
						id: "local",
						title: "Backup",
						ownerId: "owner",
						state: "recording",
						startedAt: scene.startedAtMs + 78000,
						endedAt: null,
						durationMs: 5100,
						savedDurationMs: 4000,
						sampleRate: 16000,
						channels: 1,
						segments: [],
						error: null,
						backup: {
							meetingId: scene.meetingId,
							sourceId: "backup",
							firstSegmentIndex: 0,
							clockOffsetMs: 0,
						},
					},
				}}
			/>
		</I18nextProvider>,
	);
	expect(screen.getByRole("button", { name: "停止本机录音" })).toBeVisible();
	expect(document.querySelector("header")).toHaveTextContent("本机备份中");
	expect(document.querySelector("header output")).toHaveTextContent("00:00:05");
});
