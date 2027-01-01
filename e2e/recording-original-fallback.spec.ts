import { expect, test } from "@playwright/test";
import type { MeetingRecord } from "@yonder/protocol";
import { conversation, isolateChat, message, recordingTask } from "./chat-fixture.ts";

const id = "mtg_01KB0ANQFMWYK4RG97RVMFE0YF";
const meeting: MeetingRecord = {
	id,
	clientRecordingId: "recording-original-fallback",
	conversationId: conversation.id,
	title: "发布复盘",
	sourceState: "ended",
	startedAt: 1_790_000_000_000,
	endedAt: 1_790_000_012_000,
	durationMs: 12_000,
	uploadedDurationMs: 12_000,
	audioRetained: true,
	status: "failed",
	segments: [{ index: 0, durationMs: 12_000, byteLength: 384_044, uploaded: true }],
	batches: [],
	clips: [{ id: "primary.demo", elapsedMs: 8000, durationMs: 3000 }],
	transcript: [
		"00:00:01.150–00:00:02.650 第1段说话人1：今天先复盘发布。",
		"00:00:02.900–00:00:04.400 第1段说话人1：周五前补完回归。",
		"第2段 · 说话人归属待确认",
		"00:00:05.100–00:00:06.200 归属待确认：回归结果写在任务里。",
	].join("\n"),
	summary: null,
	summaryRunId: null,
	resultMessageId: null,
	failedStage: "transcription",
	errorCode: "meeting_final_asr_storage_failed",
};

for (const width of [1280, 760, 390]) {
	test(`original caption fallback formats paragraphs at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 844 });
		await isolateChat(page, {
			items: [{ ...message("recording-01", ""), meeting: { id, title: meeting.title } }],
		});
		await recordingTask(page, meeting);
		await page.route(`**/v1/meetings/${id}`, (route) => route.fulfill({ json: meeting }));
		await page.goto("/messages/main");
		await page.getByRole("button", { name: `查看录音笔记 · ${meeting.title}` }).click();
		await expect(page.locator("[data-task-chat] h2")).toHaveText(meeting.title);
		await page
			.locator("[data-item-recording]")
			.getByRole("button", { name: /查看录音笔记/ })
			.click();
		const reader = page.locator("[data-recording-reader]");
		await expect(reader.getByRole("radio", { name: "原文" })).toBeChecked();
		await expect(reader.getByText("今天先复盘发布。 周五前补完回归。", { exact: true })).toBeVisible();
		await expect(reader.getByText("说话人 1", { exact: true })).toHaveCount(1);
		await expect(reader.getByText("回归结果写在任务里。", { exact: true })).toBeVisible();
		await expect(reader.getByText(/归属待确认|00:00:05\.100|00:00:06\.200/)).toHaveCount(0);
		await expect(reader.getByRole("button", { name: "跳到录音的 00:02" })).toHaveCount(0);
		await reader.getByRole("button", { name: "跳到录音的 00:05" }).click();
		await expect(reader.getByRole("slider", { name: "播放进度" })).toHaveValue("5100");
		await expect(reader.locator(".meeting-transcript-clip")).toHaveText(/视频.*3秒/);
		await reader.screenshot({ path: info.outputPath("original.png"), animations: "disabled" });
	});
}

for (const width of [1280, 390]) {
	test(`recording topics survive stop and remain playable at ${width}px`, async ({ page }, info) => {
		const draft: MeetingRecord = {
			...meeting,
			status: "summarizing",
			failedStage: null,
			errorCode: null,
			liveSummary: {
				title: "上线前的回归计划",
				body: "**[00:01] 发布复盘**\n- 周五前补完回归。\n\n**[00:05] 结果交付**\n- 回归结果写在任务里。",
				throughMs: 10_000,
			},
			notes: [
				{ id: "demo", sourceId: "primary", text: "先验证手机端。", serverAtMs: meeting.startedAt + 3_000 },
				{
					id: "suggestion:demo",
					sourceId: "primary",
					text: "可以再确认谁负责验收。",
					serverAtMs: meeting.startedAt + 6_000,
				},
			],
		};
		await page.setViewportSize({ width, height: 844 });
		await isolateChat(page, {
			items: [{ ...message("recording-01", ""), meeting: { id, title: meeting.title } }],
		});
		await recordingTask(page, draft);
		await page.route(`**/v1/meetings/${id}`, (route) => route.fulfill({ json: draft }));
		await page.goto("/messages/main");
		await page.getByRole("button", { name: `查看录音笔记 · ${meeting.title}` }).click();
		await expect(page.locator("[data-task-chat] h2")).toHaveText(meeting.title);
		await page
			.locator("[data-item-recording]")
			.getByRole("button", { name: /查看录音笔记/ })
			.click();
		const reader = page.locator("[data-recording-reader]");
		await expect(reader.getByText("先验证手机端。")).toBeVisible();
		await page.screenshot({ path: info.outputPath("archive-topics.png"), animations: "disabled", scale: "css" });
		await expect(reader.getByRole("radio", { name: "话题" })).toBeChecked();
		await expect(reader.getByText("上线前的回归计划")).toBeVisible();
		await expect(reader.getByText("可以再确认谁负责验收。")).toBeVisible();
		await expect(reader.locator(".meeting-transcript-clip")).toHaveText(/视频.*3秒/);
		await reader.getByRole("button", { name: /00:05/ }).click();
		await expect(reader.getByRole("slider", { name: "播放进度" })).toHaveValue("5000");
		await reader.getByRole("radio", { name: "原文" }).click();
		await expect(reader.getByText("今天先复盘发布。 周五前补完回归。", { exact: true })).toBeVisible();
		await expect(reader.getByText("可以再确认谁负责验收。")).toHaveCount(0);
	});
}
