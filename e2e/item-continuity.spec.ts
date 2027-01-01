import { devices, expect, test } from "@playwright/test";
import type { ItemDetail } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotStatus } from "./chat-fixture.ts";

const progress = "已核对周一到周四的记录，整理好四份观察报告。";
const blocker = "周五的记录有两个版本，时间和地点都不同，暂时无法合并。";
const question = "请确认采用上午的记录还是下午的记录？";
const ask = message("ask-01", "帮我整理本周的观鸟报告。", true);
const reply = message("reply-02", "我先比对每天的观察记录，再合并成一份报告。");
const followUp = message("ask-04", "补上周五的记录。", true);
const item: ItemDetail = {
	id: "task-01",
	title: "汇总本周的观鸟报告并检查所有记录",
	briefTitle: "本周观鸟报告",
	source: "subtask",
	state: "waiting_user",
	botMemberId: bot.id,
	conversationId: conversation.id,
	startedAt: ask.createdAt,
	endedAt: "2026-11-15T00:15:00Z",
	result: [progress, blocker, question].join("\n\n"),
	failureReason: null,
	instruction: null,
	relatedMessages: [ask, reply, followUp],
	steps: [],
	cancellable: true,
	pausable: false,
};

for (const [layout, viewport] of Object.entries({
	desktop: { width: 1180, height: 760 },
	phone: devices["iPhone 13"].viewport,
})) {
	test.describe(layout, () => {
		test.use({
			...(layout === "phone" ? { isMobile: true, hasTouch: true, userAgent: devices["iPhone 13"].userAgent } : {}),
			viewport,
			reducedMotion: "reduce",
			deviceScaleFactor: 1,
		});
		test("focused chat shows original messages without adding an extra confirmation", async ({ page }, info) => {
			await isolateChat(page, { items: [ask, reply, message("msg-03", "明天晴天。"), followUp] });
			await page.route(`**/v1/items/${item.id}`, (r) => r.fulfill({ json: item }));
			await page.goto(`/ai?focus=${item.id}`);
			const focus = page.locator("[data-item-focus]");
			await expect(focus.getByText("补上周五的记录。")).toBeVisible();
			await expect(focus.getByRole("button", { name: "返回聊天" })).toHaveCount(0);
			await page.screenshot({ path: info.outputPath("focus.png") });
			await expect(focus.getByText(question)).toHaveCount(1);
			await expect(focus.getByText("等你确认")).toHaveCount(1);
			const other = focus.locator('[data-message-id="msg-03"]');
			await expect(other).toHaveCount(0);
			await focus.getByRole("button", { name: "展开另 1 条消息" }).click();
			await expect(other).toContainText("明天晴天。");
		});
		test("a long result expands in the chat without hiding its conclusion or cutting Markdown", async ({
			page,
		}, info) => {
			const conclusion = "这周记录了十六种鸟。";
			const ending = "最后一项已通过交叉复核。";
			const report: ItemDetail = {
				...item,
				state: "completed",
				latestSummary: conclusion,
				result: [
					"## 本周观察",
					...Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 条记录已核对，地点为湿地公园。`),
					`**${ending}**`,
				].join("\n\n"),
				relatedMessages: [],
			};
			await isolateChat(page);
			await page.route(`**/v1/items/${item.id}`, (r) => r.fulfill({ json: report }));
			await page.goto(`/ai?activity=items&focus=${item.id}`);
			const focus = page.locator("[data-item-focus]");
			const bubble = focus.locator(".message-bubble").filter({ hasText: conclusion });
			const body = bubble.locator(".long-message-body");
			await expect(bubble.getByText(conclusion)).toBeInViewport();
			await expect(bubble.getByText("结果预览")).toHaveCount(0);
			await expect(body).toHaveAttribute("data-long-message-collapsed", "true");
			const end = body.locator("strong").filter({ hasText: ending });
			await expect(end).not.toBeInViewport();
			await expect(body).toContainText(ending);
			const back = focus.getByRole("button", { name: "返回聊天" });
			const composer = page.locator("textarea.composer-text");
			await expect(composer).not.toBeEditable();
			await expect(back).toBeInViewport({ ratio: 1 });
			await page.screenshot({ path: info.outputPath("folded.png") });
			await bubble.getByRole("button", { name: "展开全文", expanded: false }).click();
			await expect(body).not.toHaveAttribute("data-long-message-collapsed");
			await expect(back).toBeInViewport({ ratio: 1 });
			await end.scrollIntoViewIfNeeded();
			await expect(end).toBeInViewport();
			await expect(back).toBeInViewport({ ratio: 1 });
			await page.screenshot({ path: info.outputPath("expanded.png") });
			await bubble.getByRole("button", { name: "收起", expanded: true }).click();
			await expect(body).toHaveAttribute("data-long-message-collapsed", "true");
			await back.click();
			await expect(page).toHaveURL("/ai");
			await expect(composer).toBeEditable();
		});
		test("pending work stays readable after a follow-up without a Bot reply", async ({ page }, info) => {
			await isolateChat(page, { items: [ask, reply, message("msg-03", "明天晴天。"), followUp] });
			await page.route(`**/v1/bots/${bot.id}/status?**`, (r) =>
				r.fulfill({ json: { items: [item], activity: [], pending: [] } }),
			);
			await page.route(`**/v1/items/${item.id}`, (r) => r.fulfill({ json: item }));
			await page.route(
				(url) => url.pathname === "/v1/items" && url.searchParams.has("activeSubtasks"),
				(r) =>
					r.fulfill({
						json: {
							items: [{ ...item, id: "other", state: "running", title: "准备下周的行程", endedAt: null, result: null }],
							nextCursor: null,
						},
					}),
			);
			await page.goto("/ai");
			await openBotStatus(page);
			const row = page.getByRole("button", { name: /本周观鸟报告.*等你确认/ });
			await expect(row).toBeVisible();
			const stamp = (await row.locator("time").textContent()) ?? "";
			expect(stamp).toMatch(/结束于 2026年11月\d+日 \d{2}:\d{2}/);
			await page.screenshot({ path: info.outputPath("list.png") });
			await row.click();
			await expect(page).toHaveURL(`/ai?activity=items&focus=${item.id}`);
			const pane = page.locator("[data-item-focus]");
			await expect(pane.locator("[data-task-chat] time")).toHaveText(stamp);
			await expect(pane.getByText("任务已发起")).toHaveCount(0);
			await expect(pane.getByText("等你确认")).toHaveCount(1);
			await expect(pane.getByText(progress)).toBeVisible();
			await page.screenshot({ path: info.outputPath("progress.png") });
			await expect(pane.getByText(progress)).toBeInViewport();
			await expect(pane.getByText(blocker)).toBeInViewport();
			await expect(pane.getByText(question)).toBeInViewport();
			await expect(pane.getByRole("heading", { name: "本周观鸟报告" })).toBeVisible();
			await expect(page.locator("[data-chat-agent-task]")).toHaveCount(0);
			await expect(pane.getByText("补上周五的记录。")).toBeInViewport();
			await expect(pane.getByText(question)).toHaveCount(1);
			await expect(pane.locator('[data-message-id="msg-03"]')).toHaveCount(0);
			await expect(pane.getByRole("button", { name: "展开另 1 条消息" })).toHaveCount(0);
		});
	});
}

test("a failed schedule keeps its explanation when opening the run from Bot activity", async ({ page }) => {
	const failed: ItemDetail = {
		...item,
		id: "calendar-run",
		source: "schedule_run",
		title: "日历同步",
		briefTitle: "日历同步",
		state: "failed",
		failureReason: "calendar_unavailable",
		latestSummary: "日历权限已关闭，未能写入日程。",
		result: null,
		relatedMessages: [],
	};
	await isolateChat(page);
	await page.route(`**/v1/bots/${bot.id}/status?**`, (r) =>
		r.fulfill({ json: { items: [failed], activity: [], pending: [] } }),
	);
	await page.route(`**/v1/items/${failed.id}`, (r) => r.fulfill({ json: failed }));
	await page.goto("/ai");
	await openBotStatus(page);
	const row = page.getByRole("list", { name: "已结束" }).getByRole("button", { name: /日历同步.*失败/ });
	await expect(row).toContainText("日历权限已关闭，未能写入日程。");
	await row.click();
	await expect(page).toHaveURL(`/ai?activity=items&focus=${failed.id}`);
	const focus = page.locator("[data-item-focus]");
	await expect(focus.locator("[data-task-chat]")).toContainText(/日历同步.*失败/);
	await expect(focus.getByText("日历权限已关闭，未能写入日程。")).toBeInViewport();
	await expect(focus).not.toContainText(/calendar_unavailable|这次没有回复/);
});

test("live resume and a second wait update the same open item without reloading", async ({ page }) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const chat = await isolateChat(page, { items: [ask, reply, followUp] });
	let detail = item;
	await page.route(`**/v1/items/${item.id}`, (r) => r.fulfill({ json: detail }));
	await page.goto(`/ai?activity=items&focus=${item.id}`);
	await expect.poll(chat.connected).toBe(true);
	const pane = page.locator("[data-item-focus]");
	const header = pane.locator("[data-task-chat]");
	await expect(pane.getByText(question)).toBeVisible();
	const child = {
		id: item.id,
		conversationId: item.conversationId,
		title: item.title,
		createdAt: item.startedAt,
		parentRunId: null,
	};
	detail = { ...item, state: "running", result: null, endedAt: null, waitingReason: "等待读取记录" };
	chat.updateSubtask({ ...child, status: "background" });
	await expect(pane.getByText(/等待读取记录/)).toBeVisible();
	await expect(header).toContainText("进行中");
	await expect(header).not.toContainText("等你确认");
	await expect(pane.getByText(question)).toHaveCount(0);
	detail = { ...item, result: "已选用下午的记录。\n\n是否保留原始照片？" };
	chat.updateSubtask({ ...child, status: "waiting_user" });
	await expect(pane.getByText("是否保留原始照片？")).toBeVisible();
	await expect(header).toContainText("等你确认");
	await expect(pane.getByText(/等待读取记录/)).toHaveCount(0);
	await expect(page).toHaveURL(`/ai?activity=items&focus=${item.id}`);
});

test("the focused avatar cannot pause an unrelated active reply", async ({ page }, info) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const other = message("sent-06", "明天有雨吗？", true);
	const typing = message("reply-07", "正在查询", false, true);
	const running = {
		...typing,
		run: {
			id: "run-07",
			conversationId: conversation.id,
			messageId: typing.id,
			userMessageId: other.id,
			status: "running" as const,
		},
	};
	await isolateChat(page, { items: [ask, reply, followUp, other, running] });
	await page.route(`**/v1/items/${item.id}`, (route) => route.fulfill({ json: item }));
	await page.goto(`/ai?focus=${item.id}`);
	await expect(page.locator("[data-item-focus]").getByText("补上周五的记录。")).toBeVisible();
	const identity = page.locator("[data-chat-agent-identity]");
	await identity.click({ button: "right" });
	await page.screenshot({ path: info.outputPath("stop.png") });
	await expect(page.getByRole("menuitem", { name: "暂停", exact: true })).toHaveCount(0);
});
