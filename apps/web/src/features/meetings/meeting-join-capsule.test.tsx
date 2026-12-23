// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import type { MeetingLiveCurrent } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MeetingJoinCapsule } from "./meeting-join-panel.tsx";

test("an observer sees the source, only a locally recording backup sees a running timer", () => {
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
	const view = (backupRecording: boolean) => (
		<I18nextProvider i18n={i18n}>
			<MeetingJoinCapsule backupRecording={backupRecording} scene={scene} capsuleRef={null} onOpen={vi.fn()} />
		</I18nextProvider>
	);
	const { rerender } = render(view(false));
	expect(screen.getByRole("button", { name: "展开录音", description: "录音笔记 · Mac" })).toBeVisible();
	expect(document.querySelector("output")).toBeNull();
	expect(screen.queryByText("正在听")).toBeNull();
	rerender(view(true));
	expect(screen.getByText("正在听")).toBeInTheDocument();
	expect(document.querySelector("output")).not.toBeNull();
});
