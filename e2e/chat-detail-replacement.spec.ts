import { expect, test } from "@playwright/test";
import type { ItemDetail, MeetingRecord, Message } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotProfile, openBotStatus } from "./chat-fixture.ts";

test("desktop task and recording chats leave no stale search, identity or file pane in Back history", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1360, height: 820 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	const meetingTitle = "项目周会";
	const taskTitle = "整理交付清单";
	const fileTitle = "交付清单.md";
	const record: MeetingRecord = {
		id: "right-pane-meeting",
		clientRecordingId: "right-pane-recording",
		conversationId: conversation.id,
		title: meetingTitle,
		sourceState: "ended",
		startedAt: Date.parse("2026-11-15T00:00:01Z"),
		endedAt: Date.parse("2026-11-15T00:00:05Z"),
		durationMs: 4000,
		uploadedDurationMs: 4000,
		status: "completed",
		segments: [],
		batches: [],
		transcript: "00:01 已核对周会纪要",
		summary: "已核对周会纪要",
		summaryRunId: null,
		resultMessageId: null,
		failedStage: null,
		errorCode: null,
	};
	const task: ItemDetail = {
		id: "right-pane-task",
		source: "conversation",
		title: taskTitle,
		state: "completed",
		botMemberId: bot.id,
		conversationId: "right-pane-task",
		startedAt: "2026-11-15T00:00:05Z",
		endedAt: "2026-11-15T00:00:06Z",
		result: "已核对任务详情",
		failureReason: null,
		instruction: null,
		steps: [],
		cancellable: false,
		pausable: false,
	};
	const bytes = Buffer.from("# 交付清单\n\n已核对文件正文。\n");
	const items: Message[] = [
		{ ...message("peer-detail-01", null), meeting: { id: record.id, title: meetingTitle } },
		{ ...message("peer-detail-02", null), taskSession: { id: task.id, title: taskTitle } },
		{
			...message("peer-detail-03", "附上交付清单。"),
			attachments: [
				{ id: "right-pane-file", name: fileTitle, mimeType: "text/markdown", size: bytes.length, kind: "file" },
			],
		},
	];
	await isolateChat(page, { items });
	await page.route(`**/v1/meetings/${record.id}`, (route) => route.fulfill({ json: record }));
	const meeting: ItemDetail = {
		...task,
		id: record.id,
		source: "meeting",
		title: meetingTitle,
		conversationId: record.conversationId,
		result: record.summary,
	};
	for (const item of [meeting, task]) {
		await page.route(`**/v1/items/${item.id}`, (route) => route.fulfill({ json: item }));
		await page.route(`**/v1/items/${item.id}/session`, (route) =>
			route.fulfill({ json: { conversation: { ...conversation, id: item.id, isPrimary: false, title: item.title } } }),
		);
		await page.route(`**/v1/conversations/${item.id}/messages**`, (route) =>
			route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } }),
		);
	}
	await page.route("**/v1/attachments/right-pane-file/content", (route) =>
		route.fulfill({ contentType: "text/markdown", body: bytes }),
	);
	await page.goto("/ai");
	const pane = page.locator("[data-detail-pane]");
	const panel = pane.locator("[data-detail-tab-panel]");
	for (const [index, title] of [meetingTitle, taskTitle, fileTitle].entries()) {
		await page.getByRole("button", { name: "查找聊天记录" }).click();
		const actions = page.getByRole("dialog", { name: "查找聊天记录" });
		await actions.getByRole("searchbox", { name: "查找聊天记录" }).fill(title);
		await expect(actions.getByRole("status")).toContainText("找到 1 条");
		await actions.getByRole("button", { name: new RegExp(title) }).click();
		await expect(page.locator(`[data-message-id="peer-detail-0${index + 1}"]`)).toHaveAttribute(
			"data-message-highlighted",
		);
		await expect(actions).toHaveCount(0);
		await expect(pane).toBeHidden();
	}
	await openBotProfile(page);
	await expect(panel).toHaveCount(1);
	// On a wide desktop the header control opens Bot status as a popover, not a dock tab; the Bot
	// preferences tab opens advanced settings.
	await page.getByRole("button", { name: "助理状态", exact: true }).click();
	const status = page.getByRole("dialog", { name: "助理状态", exact: true });
	await expect(status).toBeVisible();
	await expect(status.getByRole("heading", { name: "近期动态", exact: true })).toBeVisible();
	await expect(panel).toHaveCount(1);
	await status.getByRole("radio", { name: "设定" }).click();
	await status.getByRole("button", { name: "模型", exact: true }).click();
	await expect(pane.getByRole("region", { name: "模型", exact: true })).toBeVisible();
	await expect(panel).toHaveCount(1);
	await page.getByRole("button", { name: new RegExp(meetingTitle) }).click();
	await expect(page).toHaveURL(`/tasks/${record.id}`);
	const header = page.locator("[data-task-chat]");
	await expect(header.getByRole("heading", { name: meetingTitle })).toBeVisible();
	await expect(panel).toHaveCount(0);
	await page
		.locator("[data-item-recording]")
		.getByRole("button", { name: new RegExp(meetingTitle) })
		.click();
	await expect(pane.locator("[data-recording-reader]")).toContainText("已核对周会纪要");
	await expect(panel).toHaveCount(1);
	await pane.getByRole("button", { name: "返回", exact: true }).click();
	await expect(panel).toHaveCount(0);
	await page.goBack();
	await expect(page).toHaveURL(/\/ai$/);
	await page.getByRole("button", { name: new RegExp(taskTitle) }).click();
	await expect(page).toHaveURL(`/tasks/${task.id}`);
	await expect(header.getByRole("heading", { name: taskTitle })).toBeVisible();
	await expect(page.getByText("已核对任务详情", { exact: true })).toBeVisible();
	await expect(page.locator("[data-task-pane-reader]")).toHaveCount(0);
	await expect(panel).toHaveCount(0);
	await page.goBack();
	await expect(page).toHaveURL(/\/ai$/);
	await page.getByRole("button", { name: `打开 ${fileTitle}`, exact: true }).click();
	await expect(pane.locator("[data-attachment-pane-reader]")).toContainText("已核对文件正文");
	await expect(panel).toHaveCount(1);
	await expect(pane.getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("chat-single-detail.png"), animations: "disabled" });
	await pane.getByRole("button", { name: "关闭全部", exact: true }).click();
	await expect(panel).toHaveCount(0);
	await expect(page.getByRole("log")).toBeVisible();
	await expect(page).toHaveURL(/\/ai$/);
});

test("desktop focused activity keeps the profile, attachments and chat drafts in their own contexts", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1360, height: 820 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	const name = "核对结果.md";
	const bytes = Buffer.from("# 复核记录\n\n三项已核实。");
	const reply = {
		...message("check-02", "复核完成。"),
		attachments: [{ id: "focused-file", name, mimeType: "text/markdown", size: bytes.length, kind: "file" as const }],
	};
	const item: ItemDetail = {
		id: "voice",
		source: "subtask",
		title: "复核录音",
		state: "completed",
		botMemberId: bot.id,
		conversationId: conversation.id,
		startedAt: reply.createdAt,
		endedAt: reply.createdAt,
		result: reply.body,
		failureReason: null,
		instruction: null,
		steps: [],
		cancellable: false,
		pausable: false,
		relatedMessages: [reply],
	};
	await isolateChat(page, { items: [reply] });
	await page.route(`**/v1/bots/${bot.id}/status?**`, (route) =>
		route.fulfill({ json: { items: [item], activity: [], pending: [] } }),
	);
	await page.route(`**/v1/items/${item.id}`, (route) => route.fulfill({ json: item }));
	await page.route("**/v1/attachments/focused-file/content", (route) =>
		route.fulfill({ contentType: "text/markdown", body: bytes }),
	);
	await page.goto("/ai");
	const input = page.locator("textarea.composer-text");
	await input.fill("主聊草稿");
	await openBotProfile(page);
	const pane = page.locator("[data-detail-pane]");
	await expect(pane).toBeVisible();
	await openBotStatus(page);
	await page
		.getByRole("dialog", { name: "助理状态", exact: true })
		.getByRole("button", { name: /复核录音/ })
		.click();
	await expect(page).toHaveURL("/ai?activity=items&focus=voice");
	const focus = page.locator("[data-item-focus]");
	await expect(focus.getByRole("heading", { name: item.title })).toBeVisible();
	await expect(pane).toBeHidden();
	await expect(input).toHaveValue("");
	await page.screenshot({ path: info.outputPath("focused-chat.png"), animations: "disabled" });
	await input.fill("事项草稿");
	await focus.getByRole("button", { name: `打开 ${name}`, exact: true }).click();
	await expect(pane.locator("[data-attachment-pane-reader]")).toContainText("三项已核实。");
	await pane.getByRole("button", { name: "关闭全部", exact: true }).click();
	await expect(pane).toBeHidden();
	await expect(input).toHaveValue("事项草稿");
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page).toHaveURL("/ai");
	await expect(input).toHaveValue("主聊草稿");
	await expect(pane).toBeVisible();
});
