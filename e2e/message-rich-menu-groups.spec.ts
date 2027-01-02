import { devices, expect, type Page, test } from "@playwright/test";
import type { MeetingRecord, Message } from "@yonder/protocol";
import { conversation, isolateChat, message, recordingTask } from "./chat-fixture.ts";
import { settleQuestion } from "./fixtures/interaction-cards.ts";

/**
 * The menu on richer messages in the owner's Bot chat at `/ai`: a recording card is a button that
 * opens the note and never the menu, a recording summary's text can be copied but cannot be
 * forwarded, a file-only bubble offers download but not copy, and a question card's options do not
 * inherit the message menu.
 */
const menu = (page: Page) => page.getByRole("menu", { name: "消息菜单" });
const actionGroups = (page: Page) => menu(page).locator("[data-message-menu-group]");
const entry = (page: Page, msg: Message) => page.locator(`[data-message-id="${msg.id}"]`);

const draftNote = {
	...message("grouped-note-01", null, true),
	meeting: { id: "mtg-preview01", title: "我的录音笔记", startedAt: 1_790_000_000_000, durationMs: 12_000 },
} satisfies Message;
const botNote = {
	...message("grouped-note-02", null),
	clientNonce: "meeting-task:mtg-preview02",
	meeting: { id: "mtg-preview02", title: "Bot 整理的录音笔记", startedAt: 1_790_000_100_000, durationMs: 18_000 },
} satisfies Message;
const botSummary: Message = {
	...message("grouped-note-03", "录音摘要：已确认周末计划。"),
	meeting: { id: "mtg-preview02", title: "录音摘要详情", startedAt: 1_790_000_100_000 },
};
const question: Message = {
	...message("grouped-question-01", "周末先安排哪个任务？"),
	questionCard: {
		state: "open",
		version: 1,
		questions: [
			{
				id: "plan",
				question: "周末先安排哪个任务？",
				kind: "single",
				options: [
					{ id: "check", label: "整理清单" },
					{ id: "send", label: "发送会议纪要" },
				],
			},
		],
	},
};
const attachment: Message = {
	...message("grouped-attachment-02", null, true),
	attachments: [{ id: "grouped-txt", name: "周末清单.txt", kind: "file", mimeType: "text/plain", size: 76 }],
};
const normal = message("grouped-regular-03", "先整理清单，再把笔记发给大家。");

test("recording cards offer a context menu and open their note on click; recording summary text gains copy but not forwarding", async ({
	page,
}) => {
	await isolateChat(page, { items: [draftNote, botNote, botSummary] });
	await page.route("**/v1/meetings/mtg-preview*", (route) => {
		const id = new URL(route.request().url()).pathname.split("/").at(-1);
		const record = [draftNote.meeting, botNote.meeting].find((item) => item?.id === id);
		if (!record) return route.fallback();
		const meeting: MeetingRecord = {
			id: record.id,
			title: record.title,
			clientRecordingId: record.id,
			conversationId: conversation.id,
			sourceState: "ended",
			startedAt: record.startedAt ?? 0,
			endedAt: (record.startedAt ?? 0) + (record.durationMs ?? 0),
			durationMs: record.durationMs ?? 0,
			uploadedDurationMs: 0,
			audioRetained: false,
			status: "completed",
			progress: { completedBatches: 1, totalBatches: 1, percent: 100 },
			failedStage: null,
			errorCode: null,
			segments: [],
			batches: [],
			transcript: "今天先整理计划，最后复核清单。",
			summary: null,
			summaryRunId: null,
			resultMessageId: null,
		};
		return route.fulfill({ json: meeting });
	});
	for (const note of [draftNote, botNote]) {
		await recordingTask(page, note.meeting);
		await page.goto("/ai");
		const button = entry(page, note).getByRole("button", { name: /查看录音笔记/ });
		await expect(button).toBeVisible();
		await button.click({ button: "right" });
		await expect(menu(page)).toBeVisible();
		await expect(menu(page).getByRole("menuitem", { name: "删除" })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(menu(page)).toBeHidden();
		await button.click();
		await page
			.locator("[data-item-recording]")
			.getByRole("button", { name: /查看录音笔记/ })
			.click();
		await expect(page.locator("[data-recording-reader]")).toBeVisible();
	}
	await page.goto("/ai");
	await entry(page, botSummary).locator(".message-bubble").click({ button: "right" });
	await expect(menu(page).getByRole("menuitem", { name: "复制", exact: true })).toBeVisible();
	await expect(menu(page).getByRole("menuitem", { name: /转发|多选/ })).toHaveCount(0);
});

test("file-only bubble has download but not copy; question card does not inherit the menu", async ({ page }) => {
	await isolateChat(page, { items: [question, attachment] });
	await page.route(`**/v1/messages/${question.id}/question`, (route) =>
		route.fulfill({ json: settleQuestion(question, route.request().postDataJSON()) }),
	);
	await page.route("**/v1/attachments/grouped-txt/download?*", (route) =>
		route.fulfill({ json: { url: "https://media.test/grouped-note.txt" } }),
	);
	await page.route("https://media.test/grouped-note.txt", (route) =>
		route.fulfill({
			body: "Test attachment: weekend checklist",
			contentType: "text/plain",
			headers: { "access-control-allow-origin": "*" },
		}),
	);
	await page.goto("/ai");
	const choice = entry(page, question).getByRole("radio", { name: "整理清单" });
	const label = entry(page, question).getByText("整理清单", { exact: true });
	await label.click({ button: "right" });
	await expect(menu(page)).toBeHidden();
	await expect(choice).toBeEnabled();
	await label.click();
	await expect(choice).toBeChecked();
	await expect(choice).toBeDisabled();
	const tile = entry(page, attachment).locator('[data-attachment-id="grouped-txt"] button');
	await tile.click({ button: "right" });
	const files = actionGroups(page).filter({ has: page.getByRole("menuitem", { name: "下载", exact: true }) });
	await expect(files.getByRole("menuitem")).toHaveText(["下载", "回复", "转发", "记下", "多选"]);
	await expect(menu(page).getByRole("menuitem", { name: "复制", exact: true })).toHaveCount(0);
	const downloaded = page.waitForEvent("download", { timeout: 8000 });
	await menu(page).getByRole("menuitem", { name: "下载", exact: true }).click();
	expect((await downloaded).suggestedFilename()).toBe("周末清单.txt");
});

test.describe("320px phone", () => {
	const { userAgent } = devices["iPhone 15"];
	test.use({ viewport: { width: 320, height: 660 }, userAgent, hasTouch: true, isMobile: true });
	test("long press shows separated groups, remains in viewport and keeps full-width rows", async ({ page }, info) => {
		await isolateChat(page, { items: [normal] });
		await page.goto("/ai");
		const target = entry(page, normal).locator(".message-bubble");
		const box = await target.boundingBox();
		if (!box) throw new Error("Expected a message bubble");
		const session = await page.context().newCDPSession(page);
		await session.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [{ x: box.x + box.width - 14, y: box.y + 14 }],
		});
		await expect(menu(page)).toBeVisible();
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await session.detach();
		// content, feedback and manage: a Bot's message in the Bot's own chat.
		await expect(actionGroups(page)).toHaveCount(3);
		await expect(actionGroups(page)).toHaveText(["复制回复选取文字转发记下多选", "点赞点踩", "删除"]);
		expect(
			await actionGroups(page)
				.first()
				.evaluate((el) => getComputedStyle(el, "::before").content),
		).toBe("none");
		const rule = await actionGroups(page)
			.nth(1)
			.evaluate((el) => {
				const line = getComputedStyle(el, "::before");
				return {
					height: parseFloat(line.height),
					inset: parseFloat(line.insetInlineStart),
					width: parseFloat(line.width),
					group: el.clientWidth,
				};
			});
		expect(rule.height).toBe(1);
		expect(rule.inset).toBeGreaterThan(10);
		expect(rule.width).toBeLessThan(rule.group - 20);
		await expect(menu(page).getByRole("menuitem", { name: "更多", exact: true })).toHaveCount(0);
		const bounds = await menu(page).boundingBox();
		const item = await menu(page).getByRole("menuitem", { name: "复制", exact: true }).boundingBox();
		if (!bounds || !item) throw new Error("Expected a visible menu");
		// The touch floor is 11rem (176px); the panel only grows if a label needs more.
		expect(bounds.width).toBeGreaterThanOrEqual(176);
		expect(bounds.x).toBeGreaterThanOrEqual(7);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(313);
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(653);
		expect(item.width).toBeGreaterThan(bounds.width - 22);
		expect(item.height).toBeGreaterThanOrEqual(44);
		await page.screenshot({ path: info.outputPath("grouped-mobile-menu.png"), animations: "disabled" });
	});
});
