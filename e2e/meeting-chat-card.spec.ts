import { expect, test } from "@playwright/test";
import type { MeetingRecord, Message } from "@yonder/protocol";
import { conversation, isolateChat, message, recordingTask } from "./chat-fixture.ts";

test("keeps a recording on the owner's side and opens the complete original after the live update", async ({
	page,
}, info) => {
	const meetingId = "recording-chat-card";
	const initialMeeting = { id: meetingId, title: "产品讨论", status: "transcribing" } as const;
	const card: Message = {
		...message("recording-message-02", ""),
		clientNonce: `meeting-task:${meetingId}`,
		meeting: initialMeeting,
	};
	const firstWords = "这个功能由周五发布。";
	const lastWords = "完整原文里的最后一段。";
	const record: MeetingRecord = {
		id: meetingId,
		clientRecordingId: "local-recording",
		conversationId: conversation.id,
		title: "产品讨论",
		sourceState: "ended",
		startedAt: Date.parse(card.createdAt),
		endedAt: Date.parse(card.createdAt) + 8_000,
		durationMs: 8_000,
		uploadedDurationMs: 8_000,
		status: "completed",
		segments: [],
		batches: [],
		transcript: `00:00:01.000–00:00:02.000 第1段说话人1：${firstWords}\n00:00:07.000–00:00:08.000 第1段说话人2：${lastWords}`,
		progress: { completedBatches: 1, totalBatches: 1, percent: 100 },
		summary: "另一处显示的整理稿。",
		summaryRunId: null,
		resultMessageId: null,
		failedStage: null,
		errorCode: null,
	};
	const report: Message = {
		...message("legacy-summary-03", "Bot 写的旧纪要"),
		clientNonce: "meeting:old-id:result",
		meeting: { id: "old-id", title: "旧录音" },
	};
	const relay = await isolateChat(page, { items: [card, report] });
	await page.route(`**/v1/meetings/${meetingId}`, (route) => route.fulfill({ json: record }));
	await recordingTask(page, record);
	await page.goto(`/messages/${conversation.id}`);
	const row = page.locator(`[data-message-id="${card.id}"]`);
	await expect(row.getByRole("status")).toHaveText("正在转写");
	await expect.poll(relay.connected).toBe(true);
	relay.update({
		...card,
		version: 2,
		meeting: { ...initialMeeting, status: "completed", transcriptPreview: `[00:01] 说话人 1：${firstWords}` },
	});
	await expect(row).toContainText(firstWords);
	await expect(row.getByRole("status")).toHaveCount(0);
	const previous = page.locator(`[data-message-id="${report.id}"]`);
	for (const [layout, width] of [
		["desktop", 1180],
		["narrow", 820],
		["mobile", 390],
	] as const) {
		await page.setViewportSize({ width, height: 820 });
		await expect(row.locator("xpath=ancestor::*[@data-run-sender][1]")).toHaveAttribute("data-run-sender", "self");
		await expect(previous).toHaveAttribute("data-message-sender", "other");
		await expect(row.getByRole("button")).toBeInViewport();
		const note = await row.getByRole("button").boundingBox();
		const line = await row.boundingBox();
		if (!note || !line) throw new Error("Recording card has no visible layout");
		expect(note.x).toBeGreaterThan(line.x);
		expect(note.x + note.width).toBeCloseTo(line.x + line.width, 0);
		await page.screenshot({ path: info.outputPath(`${layout}.png`), animations: "disabled" });
	}
	await row.getByRole("button").click();
	await expect(page).toHaveURL(`/tasks/${meetingId}`);
	await expect(page.locator("[data-task-chat] h2")).toHaveText(record.title);
	await expect(page.locator("[data-item-recording]")).toContainText("另一处显示的整理稿。");
	await expect(page.locator("[data-recording-reader]")).toHaveCount(0);
	await page
		.locator("[data-item-recording]")
		.getByRole("button", { name: /查看录音笔记/ })
		.click();
	const reader = page.locator("[data-recording-reader]");
	await reader.getByRole("radio", { name: "原文" }).click();
	await expect(reader.getByText(lastWords)).toBeVisible();
});
