import { devices, expect, type Page, test } from "@playwright/test";
import type { ItemDetail, Message, Run } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";
import { watchedSessions } from "./fixtures/task-links.ts";

const question = "帮我整理这周的发布清单";
const primaryPath = `/messages/${conversation.id}`;
const dotsSelector = "[data-bot-waiting]";
const composer = (page: Page) => page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });

function waitingReply(input: Message, n: number, status: Run["status"] = "running"): Message & { run: Run } {
	const reply = message(`reply-${n}`, "", false, true);
	return {
		...reply,
		conversationId: input.conversationId,
		run: { id: `run-${n}`, userMessageId: input.id, messageId: reply.id, conversationId: input.conversationId, status },
	};
}

for (const [layout, viewport] of Object.entries({
	desktop: { width: 1180, height: 760 },
	phone: devices["iPhone 13"].viewport,
})) {
	test(`an owned secondary Bot shows the same waiting bubble on ${layout}`, async ({ page }, testInfo) => {
		await page.setViewportSize(viewport);
		const secondaryBot = { ...bot, id: "secondary-bot", displayName: "子 BOT", isDefault: false };
		const secondary = {
			...conversation,
			id: "secondary-chat",
			isPrimary: false,
			members: [
				{ memberId: person.id, ...person },
				{ memberId: secondaryBot.id, ...secondaryBot },
			],
		};
		const input = { ...message("ask-11", question, true), conversationId: secondary.id };
		const api = await isolateChat(page, { items: [input] });
		await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, secondary] } }));
		await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [secondaryBot] } }));
		await page.goto(`/messages/${secondary.id}`);
		await expect(page.getByRole("log").getByText(question, { exact: true })).toBeVisible();
		await expect.poll(api.connected).toBe(true);
		const waiting = page.locator(dotsSelector);
		await expect(waiting).toHaveCount(0);
		const reply = { ...waitingReply(input, 12), senderId: secondaryBot.id };
		api.create(reply);
		await expect(waiting).toBeInViewport();
		await expect(waiting.locator("i")).toHaveCount(3);
		await page.screenshot({ path: testInfo.outputPath(`${layout}-secondary-bot-waiting.png`) });
		const body = "第一项：确认本周的上线范围。";
		api.update({ ...reply, body, version: 2 });
		await expect(page.getByRole("log").getByText(body, { exact: true })).toBeVisible();
		await expect(waiting).toHaveCount(0);
	});
}

test("primary Bot shows three dots only for an accepted reply run, follows reconnect, and swaps for real text", async ({
	page,
}, testInfo) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const history = [message("previous-08", "昨天的发布记录已整理。")];
	const api = await isolateChat(page, { items: history });
	const accepted = Promise.withResolvers<void>();
	await page.route(`**/v1/conversations/${conversation.id}/messages`, async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		await accepted.promise;
		return route.fallback();
	});
	await page.goto(primaryPath);
	await expect(composer(page)).toBeVisible();
	await expect.poll(api.connected).toBe(true);
	await composer(page).fill(question);
	await page.getByRole("button", { name: "发送", exact: true }).click();
	await expect(page.getByRole("log").getByText(question, { exact: true })).toBeVisible();
	await expect(page.getByText("发送中…", { exact: true })).toHaveCount(0);
	const waiting = page.locator(dotsSelector);
	await expect(waiting).toHaveCount(0);
	accepted.resolve();
	await expect(page.locator('[data-message-id="sent-11"]')).toBeVisible();
	const input = history.at(1);
	if (!input) throw new Error("Expected the accepted user message");
	const reply = waitingReply(input, 12, "queued");
	history.push(reply);
	api.create(reply);
	await expect(waiting).toHaveCount(1);
	const running = { ...reply, run: { ...reply.run, status: "running" as const } };
	history[2] = running;
	api.updateRun(running.run);
	await expect(waiting.locator(".message-bubble-incoming")).toBeVisible();
	await expect(waiting.getByRole("status")).toHaveText("正在输入");
	const dots = waiting.locator("i");
	await expect(dots).toHaveCount(3);
	for (const dot of await dots.all()) {
		await expect(dot).toBeVisible();
		await expect(dot).toHaveCSS("width", "5px");
		await expect(dot).toHaveCSS("height", "5px");
		await expect(dot).toHaveCSS("animation-name", "bot-waiting-pulse");
	}
	// The waiting bubble has no timestamp or message ID. The Bot header owns Pause here.
	await expect(waiting.locator("time, [data-message-id]")).toHaveCount(0);
	await expect(waiting).not.toHaveAttribute("aria-haspopup");
	await waiting.click({ button: "right" });
	await expect(page.getByRole("menu")).toHaveCount(0);
	await expect(page.locator('[data-message-id="reply-12"]')).toHaveCount(0);
	await page.screenshot({ path: testInfo.outputPath("primary-bot-waiting.png") });

	api.updateRun({ ...running.run, current: { label: "正在核对清单" } });
	const label = waiting.getByRole("status");
	await expect(label).toHaveText("正在核对清单");
	await expect(label).toBeInViewport();
	await expect(label).toHaveCSS("font-size", "15px");
	await page.keyboard.press("Meta+Equal");
	await expect(label).toHaveCSS("font-size", "15.75px");
	await expect(dots.first()).toHaveCSS("width", "5.25px");
	await expect(dots.first()).toHaveCSS("height", "5.25px");
	await page.keyboard.press("Meta+0");
	await expect(label).toHaveCSS("font-size", "15px");

	await api.disconnect();
	await expect(waiting).toHaveCount(1);
	await expect.poll(api.connected).toBe(true);
	await expect(waiting).toHaveCount(1);
	api.update({ ...running, body: "第一项：确认本周的上线范围。", version: 2 });
	await expect(page.getByRole("log").getByText("第一项：确认本周的上线范围。", { exact: true })).toBeVisible();
	await expect(waiting).toHaveCount(0);
});

test("a private recording reply stays scoped while switching between sessions with distinct run times", async ({
	page,
}, testInfo) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const now = Date.now();
	const recording: ItemDetail = {
		id: "recording-item",
		title: "录音功能测试",
		source: "meeting",
		state: "completed",
		botMemberId: bot.id,
		conversationId: conversation.id,
		startedAt: new Date(now - 5 * 60_000).toISOString(),
		endedAt: new Date(now - 4 * 60_000).toISOString(),
		result: null,
		failureReason: null,
		instruction: null,
		steps: [],
		cancellable: false,
		pausable: false,
	};
	const running: ItemDetail = {
		...recording,
		id: "running-item",
		title: "定时执行每日邮件汇总和会议简报",
		source: "conversation",
		state: "running",
		conversationId: "running-item",
		startedAt: new Date(now - 75_000).toISOString(),
		endedAt: null,
	};
	const session = { ...conversation, id: "recording-session", isPrimary: false };
	// This is an ordinary task, not a connector intake. Link it from the recording
	// conversation without manufacturing a watch (which would create its own progress).
	const history: Message[] = [
		{
			...message("task-09", ""),
			conversationId: session.id,
			taskSession: { id: running.id, title: running.title },
		},
	];
	const api = await isolateChat(page);
	await watchedSessions(page);
	for (const [item, chat] of [
		[recording, session],
		[running, { ...session, id: running.id }],
	] as const) {
		await page.route(`**/v1/items/${item.id}`, (route) => route.fulfill({ json: item }));
		await page.route(`**/v1/items/${item.id}/session`, (route) => route.fulfill({ json: { conversation: chat } }));
		await page.route(`**/v1/conversations/${chat.id}/messages?**`, (route) =>
			route.fulfill({ json: { items: chat.id === session.id ? history : [], nextCursor: null, hasMore: false } }),
		);
	}
	await page.goto(`/tasks/${recording.id}`);
	await page.getByRole("complementary", { name: "详情" }).getByRole("button", { name: "返回", exact: true }).click();
	await expect(page.getByRole("log")).toBeVisible();
	await expect.poll(api.connected).toBe(true);
	const header = page
		.locator("[data-frame-header]")
		.filter({ has: page.getByRole("heading", { name: recording.title }) });
	const waiting = page.locator(dotsSelector);
	await expect(waiting).toHaveCount(0);
	await expect(header.locator("time")).toHaveCount(2);
	await expect(header.locator("time").first()).toHaveAttribute("datetime", recording.startedAt);
	await expect(header.locator("time").last()).toHaveAttribute("datetime", recording.endedAt ?? "");
	await expect(header).not.toContainText("进行中");
	const input = {
		...message("ask-11", "为什么不入记忆呢", true),
		conversationId: session.id,
		createdAt: new Date().toISOString(),
	};
	history.push(input);
	api.create(input);
	await expect(page.getByRole("log").getByText(input.body ?? "", { exact: true })).toBeVisible();
	const reply = { ...waitingReply(input, 12), createdAt: input.createdAt };
	history.push(reply);
	api.create(reply);
	await expect(page.locator(dotsSelector)).toBeVisible();
	await expect(waiting.locator("i")).toHaveCount(3);
	await expect(header.locator("time")).toHaveCount(2);
	await page.screenshot({ path: testInfo.outputPath("recording-waiting.png"), scale: "css" });
	await page.getByRole("button", { name: `打开任务 · ${running.title}` }).click();

	await expect(page).toHaveURL(/\/tasks\/running-item$/);
	await page.getByRole("complementary", { name: "详情" }).getByRole("button", { name: "返回", exact: true }).click();
	const active = page
		.locator("[data-frame-header]")
		.filter({ has: page.getByRole("heading", { name: running.title }) });
	await expect(active).toContainText("进行中");
	await expect(active.locator("time")).toHaveCount(1);
	await expect(active.locator("time")).toHaveAttribute("datetime", running.startedAt);
	await expect(waiting).toHaveCount(0);
	await expect(page.getByRole("heading", { name: "还没有消息" })).toBeVisible();
	await expect(page.getByRole("main")).not.toContainText(input.body ?? "");
	await page.goBack();
	await expect(page).toHaveURL(new RegExp(`/tasks/${recording.id}$`));
	await page.getByRole("complementary", { name: "详情" }).getByRole("button", { name: "返回", exact: true }).click();
	await expect(waiting).toBeVisible();
	const finished = { ...reply.run, status: "completed" as const };
	history[history.indexOf(reply)] = { ...reply, run: finished };
	api.updateRun(finished);
	await expect(waiting).toHaveCount(0);
	await expect(header.locator("time")).toHaveCount(2);
});

test.describe("phone", () => {
	const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = devices["iPhone 13"];
	test.use({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor });
	test("private item chat restores one waiting bubble from history, including in reduced motion", async ({
		page,
	}, testInfo) => {
		const id = "private-item-01";
		const input = { ...message("ask-11", question, true), conversationId: id };
		const reply = waitingReply(input, 12);
		await isolateChat(page);
		const details: ItemDetail = {
			id,
			title: question,
			source: "conversation",
			state: "running",
			botMemberId: bot.id,
			conversationId: id,
			startedAt: input.createdAt,
			endedAt: null,
			result: null,
			failureReason: null,
			instruction: null,
			steps: [],
			cancellable: false,
			pausable: false,
		};
		await page.route(`**/v1/items/${id}`, (route) => route.fulfill({ json: details }));
		await page.route(`**/v1/items/${id}/session`, (route) =>
			route.fulfill({ json: { conversation: { ...conversation, id, isPrimary: false, pinned: false } } }),
		);
		await page.route(`**/v1/conversations/${id}/messages?**`, (route) =>
			route.fulfill({ json: { items: [input, reply, waitingReply(input, 13)], nextCursor: null, hasMore: false } }),
		);
		await page.goto(`/tasks/${id}`);
		const waiting = page.locator(dotsSelector);
		await expect(waiting).toHaveCount(1);
		await expect(waiting).toBeInViewport();
		await page.screenshot({ path: testInfo.outputPath("private-session-waiting.png") });
		await page.emulateMedia({ reducedMotion: "reduce" });
		await expect(waiting.locator("i").first()).toHaveCSS("animation-name", "none");
		await page.screenshot({ path: testInfo.outputPath("private-session-reduced-motion.png") });
	});
});

test("terminal, background and other chats do not get dots; an active run does not drag an older scroll position", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const input = message("ask-41", question, true);
	const reply = waitingReply(input, 42);
	const autonomous = waitingReply(input, 43);
	autonomous.run.userMessageId = "";
	const history = [
		...Array.from({ length: 38 }, (_, i) =>
			message(`prev-${String(i + 1).padStart(2, "0")}`, `历史消息 ${i + 1}`, i % 2 === 0),
		),
		input,
		autonomous,
	];
	const api = await isolateChat(page, { items: history });
	await page.goto(primaryPath);
	const waiting = page.locator(dotsSelector);
	await expect(page.getByText(question, { exact: true })).toBeVisible();
	await expect.poll(api.connected).toBe(true);
	await expect(waiting).toHaveCount(0);
	const viewport = page.getByRole("log").locator("xpath=ancestor::*[contains(@class,'overflow-y-auto')][1]");
	await viewport.evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	api.create(reply);
	await expect(waiting).toBeInViewport();
	await viewport.evaluate((el) => {
		el.scrollTop = 0;
	});
	await expect(page.locator("[data-chat-jump-latest]")).toBeVisible();
	api.updateRun({ ...reply.run, status: "completed" });
	await expect(waiting).toHaveCount(0);
	await expect(page.locator('[data-message-id="reply-42"]')).toHaveCount(0);
	api.create(waitingReply(input, 44));
	await expect(waiting).toHaveCount(1);
	await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(0);
	api.updateRun({ ...waitingReply(input, 44).run, status: "cancelled" });
	await expect(waiting).toHaveCount(0);
	api.create(waitingReply(input, 45));
	await expect(waiting).toHaveCount(1);
	api.updateRun({ ...waitingReply(input, 45).run, status: "failed", canRetry: false });
	await expect(waiting).toHaveCount(0);
});

// Group chats have no route any more: `/ai/:id` resolves only own-Bot and host visits, and a group
// is never either, so `/ai/group-chat` renders the not-found page (a91a09a5c). The assertions are
// kept as a record of the group run behaviour and skip with the commit named.
test.describe("paused group chats", () => {
	test.skip("a group with a matching user-initiated Bot run stays unchanged (a91a09a5c)", async () => {});
	test.skip("a group can keep sending while a reply to an @ mention can be stopped (a91a09a5c)", async () => {});
});

test.describe("phone activity", () => {
	const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = devices["iPhone 13"];
	test.use({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor });
	test("a running reply shows only its own live step in the original waiting bubble", async ({ page }, info) => {
		const input = message("ask-11", question, true);
		const reply = waitingReply(input, 12);
		const api = await isolateChat(page, { items: [input, reply] });
		await page.goto("/ai");
		await expect.poll(api.connected).toBe(true);
		const bubble = page.getByRole("log").locator(dotsSelector);
		const status = bubble.getByRole("status");
		await expect(status).toHaveText("正在输入");
		api.updateRun({ ...reply.run, current: { label: "正在核对清单" } });
		await expect(status).toHaveText("正在核对清单");
		await expect(status).toBeInViewport();
		await expect(bubble.locator("i")).toHaveCount(3);
		const lines = () =>
			status.evaluate((node) =>
				Math.round(node.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(node).lineHeight)),
			);
		expect(await lines()).toBe(1);
		await page.screenshot({ path: info.outputPath("live-step.png"), scale: "css" });
		const long = "正在对照这周的日程逐项核对清单中的会议时间和地点，确认各项安排是否有冲突";
		api.updateRun({ ...reply.run, current: { label: long } });
		await expect(status).toHaveText(long);
		expect(await lines()).toBeGreaterThan(1);
		expect(
			await bubble.evaluate(
				(node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth,
			),
		).toBe(true);
		await page.screenshot({ path: info.outputPath("long-step.png"), scale: "css" });
		api.updateRun({ ...reply.run, current: null, activity: [{ label: "已查阅日历" }] });
		await expect(status).toHaveText("已查阅日历");
		await expect(bubble).toHaveCount(1);
		api.updateRun({ ...reply.run, status: "completed" });
		await expect(bubble).toHaveCount(0);
	});
});

test("a watched import without messages shares one bubble with live replies and clears on the next settled poll", async ({
	page,
}) => {
	const id = "import-session";
	const first = message("ask-11", question, true);
	const input = { ...first, conversationId: id };
	const reply = waitingReply(input, 12);
	const api = await isolateChat(page, { items: [] });
	const item: ItemDetail = {
		id,
		source: "conversation",
		conversationId: id,
		title: "整理日程",
		state: "running",
		botMemberId: bot.id,
		startedAt: input.createdAt,
		endedAt: null,
		result: null,
		instruction: null,
		failureReason: null,
		steps: [],
		cancellable: false,
		pausable: false,
	};
	await watchedSessions(page, item);
	await page.route(`**/v1/items/${id}`, (route) => route.fulfill({ json: item }));
	await page.route(`**/v1/items/${id}/session`, (route) =>
		route.fulfill({ json: { conversation: { ...conversation, id, isPrimary: false } } }),
	);
	await page.route(`**/v1/conversations/${id}/messages?**`, (route) =>
		route.fulfill({ json: { items: [], hasMore: false, nextCursor: null } }),
	);
	await page.goto(`/tasks/${id}`);
	await expect.poll(api.connected).toBe(true);
	const waiting = page.locator(dotsSelector);
	await expect(waiting.getByRole("status")).toHaveText("正在整理");
	await expect(page.getByText("还没有消息")).toHaveCount(0);
	item.activity = { currentLabel: "正在核对日程", currentTool: null, lastError: null, at: input.createdAt };
	await expect(waiting.getByRole("status")).toHaveText("正在核对日程", { timeout: 6500 });
	api.create(input);
	api.create({ ...reply, run: { ...reply.run, current: { label: "正在阅读记忆" } } });
	await expect(waiting.getByRole("status")).toHaveText("正在阅读记忆");
	await expect(waiting).toHaveCount(1);
	api.updateRun({ ...reply.run, status: "completed" });
	await expect(waiting.getByRole("status")).toHaveText("正在核对日程");
	item.state = "completed";
	item.endedAt = new Date().toISOString();
	await expect(waiting).toHaveCount(0, { timeout: 6500 });
});

test("background tasks stay in the header and never replace a pending reply", async ({ page }, info) => {
	const input = message("ask-11", question, true);
	const reply = waitingReply(input, 12);
	reply.run.activity = [{ label: "安排了事项" }];
	const api = await isolateChat(page, { items: [input, reply] });
	const task: ItemDetail = {
		id: "child-1",
		source: "subtask",
		conversationId: conversation.id,
		botMemberId: bot.id,
		title: "完成率分析",
		state: "running",
		startedAt: input.createdAt,
		endedAt: null,
		steps: [],
		result: null,
		instruction: null,
		pausable: false,
		cancellable: false,
		failureReason: null,
	};
	const unrelated = [
		{ ...task, id: "elsewhere", conversationId: "other", title: "其他对话" },
		{ ...task, id: "other-bot", botMemberId: "other", title: "其他助手" },
		{ ...task, id: "old", archived: true, title: "已归档" },
	];
	let running = false;
	await page.route(
		(url) => url.pathname === "/v1/items" && url.searchParams.has("activeSubtasks"),
		(route) => route.fulfill({ json: { items: running ? [...unrelated, task] : unrelated, nextCursor: null } }),
	);
	await page.route(`**/v1/items/${task.id}`, (r) => r.fulfill({ json: task }));
	let openedSession = false;
	await page.route(`**/v1/items/${task.id}/session`, (route) => {
		openedSession = true;
		return route.abort();
	});
	await page.goto("/ai");
	await expect.poll(api.connected).toBe(true);
	const waiting = page.locator(dotsSelector);
	await expect(waiting.getByRole("status")).toHaveText("安排了事项");
	const child = {
		id: task.id,
		title: task.title,
		conversationId: task.conversationId,
		parentRunId: reply.run.id,
		createdAt: task.startedAt,
	};
	running = true;
	api.updateSubtask({ ...child, status: "background" });
	const tasks = page.locator("[data-chat-agent-task]");
	await expect(tasks).toHaveText("2 件事进行中");
	await expect(waiting.getByRole("status")).toHaveText("安排了事项");
	api.updateRun({ ...reply.run, status: "completed" });
	await expect(waiting).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("background.png"), scale: "css" });
	await tasks.click();
	const dialog = page.getByRole("dialog", { name: "进行中的事项" });
	await expect(dialog.getByRole("button", { name: "其他对话" })).toBeVisible();
	await dialog.getByRole("button", { name: task.title }).click();
	await expect(page).toHaveURL(`/ai?activity=items&focus=${task.id}`);
	const details = page.locator("[data-task-pane-reader]");
	await expect(details.getByRole("heading", { name: task.title, exact: true })).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL("/ai");
	await expect(details).toHaveCount(0);
	expect(openedSession).toBe(false);
	await expect(tasks).toHaveText("2 件事进行中");
	await expect(waiting).toHaveCount(0);
	running = false;
	api.updateSubtask({ ...child, status: "completed" });
	await expect(tasks).toHaveText("其他对话");
	await expect(waiting).toHaveCount(0);
});
