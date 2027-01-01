import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import type { ItemDetail, Message, Run } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotStatus } from "./chat-fixture.ts";
import { watchedSessions } from "./fixtures/task-links.ts";

const initial = "请整理这周的发布清单。";
const whileWaiting = "先看客户端。";
const whileStreaming = "再补上移动端的验证结果。";
const firstPart = "正在核对客户端版本和变更记录。";
const { viewport: phone, userAgent, isMobile, hasTouch, deviceScaleFactor } = devices["iPhone 13"];

function runningTask(): ItemDetail {
	return {
		id: "items-release-review",
		source: "subtask",
		title: "核对发布清单",
		state: "running",
		botMemberId: bot.id,
		conversationId: conversation.id,
		startedAt: new Date().toISOString(),
		endedAt: null,
		instruction: null,
		result: null,
		failureReason: null,
		steps: [],
		cancellable: true,
		pausable: true,
	};
}

function replyFor(id: number, status: Run["status"], body = ""): Message & { run: Run } {
	const reply = message(`reply-${id}`, body, false, true);
	return {
		...reply,
		run: {
			id: `run-${id}`,
			conversationId: conversation.id,
			messageId: reply.id,
			userMessageId: `sent-${id}`,
			status,
		},
	};
}

async function touchMenu(page: Page, target: Locator) {
	const box = await target.boundingBox();
	if (!box) throw new Error("Context menu target is outside the screen");
	const session = await page.context().newCDPSession(page);
	await session.send("Input.dispatchTouchEvent", {
		type: "touchStart",
		touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
	});
	await expect(page.getByRole("menuitem", { name: "暂停", exact: true })).toBeVisible();
	await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await session.detach();
}

for (const [layout, viewport] of Object.entries({
	desktop: { width: 1180, height: 760 },
	narrow: { width: 800, height: 760 },
	phone,
})) {
	test.describe(layout, () => {
		if (layout === "phone") test.use({ userAgent, isMobile, hasTouch, deviceScaleFactor });
		test("offers Send for follow-up drafts and only pauses the current reply from the Bot menu", async ({
			page,
		}, testInfo) => {
			await page.setViewportSize(viewport);
			const history: Message[] = [];
			const api = await isolateChat(page, { items: history });
			const task = runningTask();
			await page.route("**/v1/items?**", (route) => route.fulfill({ json: { items: [task], nextCursor: null } }));
			const actions: string[] = [];
			page.on("request", (request) => {
				const path = new URL(request.url()).pathname;
				if (request.method() === "POST" && /\/(pause|stop|cancel)$/.test(path)) actions.push(path);
			});
			const addMessage = (item: Message) => {
				history.push(item);
				api.create(item);
			};
			const finishReply = (reply: Message & { run: Run }, status: "completed" | "cancelled") => {
				const terminal = {
					...reply,
					streaming: false,
					version: reply.version + 1,
					run: { ...reply.run, status },
				};
				history[history.findIndex(({ id }) => id === reply.id)] = terminal;
				api.update(terminal);
			};
			const screenshot = (name: string) =>
				page.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: "disabled", scale: "css" });
			await page.goto(`/messages/${conversation.id}`);
			const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
			const send = page.getByRole("button", { name: "发送", exact: true });
			const stop = page.getByRole("menuitem", { name: "暂停", exact: true });
			const log = page.getByRole("log");
			const waiting = log.locator("[data-bot-waiting]");
			const identity = page.locator("[data-chat-agent-identity]");
			const status = page.getByRole("button", { name: "助理状态", exact: true });
			await expect(input).toBeVisible();
			await expect(input).toHaveValue("");
			await expect(send).toHaveCount(0);
			await expect.poll(api.connected).toBe(true);
			await expect(page.locator("[data-chat-agent-task]")).toContainText(task.title);
			await expect(identity).toHaveAttribute("aria-haspopup", "dialog");
			await expect(status).toBeVisible();

			await input.fill(initial);
			await expect(send).toBeVisible();
			await expect(send).toBeEnabled();
			if (layout === "phone") await input.press("Enter");
			else await send.click();
			await expect(log.locator('[data-message-id="sent-11"]')).toContainText(initial);
			const queued = replyFor(11, "queued");
			addMessage(queued);
			await expect(waiting).toBeVisible();
			await expect(input).toHaveValue("");
			await expect(send).toHaveCount(0);
			await expect(waiting).not.toHaveAttribute("aria-haspopup");
			await expect(page.getByRole("button", { name: "暂停", exact: true })).toHaveCount(0);
			await screenshot("00-queued-empty-draft");
			await input.fill(whileWaiting);
			await expect(send).toBeVisible();
			await expect(send).toBeEnabled();
			await screenshot("01-queued-with-draft");
			if (layout === "phone") await input.press("Enter");
			else await send.click();
			await expect(log.locator('[data-message-id="sent-12"]')).toContainText(whileWaiting);
			finishReply(queued, "completed");
			// Settling the reply leaves only the independently running task, with no reply stop action.
			await page.locator("[data-chat-agent-task]").click({ button: "right" });
			await expect(stop).toHaveCount(0);
			await expect(waiting).toHaveCount(0);
			await expect(page.locator("[data-chat-agent-task]")).toContainText(task.title);

			const running = replyFor(12, "running", firstPart);
			addMessage(running);
			const incoming = log.locator(`[data-message-id="${running.id}"]`);
			await expect(incoming).toContainText(firstPart);
			await input.fill(whileStreaming);
			await expect(send).toBeVisible();
			await expect(send).toBeEnabled();
			await screenshot("02-streaming-with-draft");
			await input.press("Enter");
			await expect(log.locator('[data-message-id="sent-13"]')).toContainText(whileStreaming);
			await expect(input).toHaveValue("");
			expect(api.sent.map(({ body }) => body)).toEqual([initial, whileWaiting, whileStreaming]);
			finishReply(running, "cancelled");
			await expect(incoming).toContainText("已停止");
			await expect(send).toHaveCount(0);

			const current = replyFor(13, "running", "我正在核对移动端验证。");
			await page.route(`**/v1/messages/${current.id}/stop`, (route) => {
				finishReply(current, "cancelled");
				return route.fulfill({ json: { ok: true } });
			});
			addMessage(current);
			addMessage(message("sent-14", "也一起看桌面端。", true));
			const next = replyFor(14, "queued");
			addMessage(next);
			await expect(waiting).toBeVisible();
			if (layout === "phone") await touchMenu(page, page.locator("[data-chat-agent-task]"));
			else await page.locator("[data-chat-agent-task]").click({ button: "right" });
			await expect(stop).toBeVisible();
			await expect(page.getByRole("menu").getByRole("menuitem")).toHaveCount(1);
			await screenshot("03-bot-pause-menu");
			await stop.click();
			await expect.poll(() => actions).toEqual([`/v1/messages/${current.id}/stop`]);
			const paused = log.locator(`[data-message-id="${current.id}"]`);
			await expect(paused).toContainText(current.body ?? "");
			await expect(paused).toContainText("已停止");
			await expect(waiting).toBeVisible();
			await expect(page.locator("[data-chat-agent-task]")).toContainText(task.title);
			await expect(send).toHaveCount(0);
		});
	});
}

test("Running tasks are managed from their tab, outside Bot status", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const task = runningTask();
	await isolateChat(page, { items: [message("task-instruction-01", initial, true)] });
	await watchedSessions(page, task);
	await page.route(
		(url) => url.pathname === "/v1/items",
		(route) => {
			const activeOnly = new URL(route.request().url()).searchParams.has("activeSubtasks");
			return route.fulfill({ json: { items: activeOnly && task.state === "paused" ? [] : [task], nextCursor: null } });
		},
	);
	await page.route(`**/v1/bots/${bot.id}/status?**`, (route) =>
		route.fulfill({ json: { items: [task], pending: [], activity: [] } }),
	);
	await page.route(`**/v1/items/${task.id}`, (route) => route.fulfill({ json: task }));
	await page.route(`**/v1/items/${task.id}/session`, (route) =>
		route.fulfill({ json: { conversation: { ...conversation, id: `${task.id}-session`, isPrimary: false } } }),
	);
	await page.route(`**/v1/models/task-sessions/${task.id}`, (route) =>
		route.fulfill({ json: { choice: null, effective: { providerId: "prv_platform", model: "标准" } } }),
	);
	await page.route(`**/v1/items/${task.id}/pause`, (route) => {
		task.state = "paused";
		return route.fulfill({ json: task });
	});
	await page.route(`**/v1/items/${task.id}/resume`, (route) => {
		task.state = "running";
		return route.fulfill({ json: task });
	});
	await page.route(`**/v1/items/${task.id}/cancel`, (route) => {
		task.state = "cancelled";
		task.pausable = false;
		return route.fulfill({ json: task });
	});
	await page.goto(`/messages/${conversation.id}`);
	const identity = page.locator("[data-chat-agent-identity]");
	await expect(page.locator("[data-chat-agent-task]")).toContainText(task.title);
	await identity.click({ button: "right" });
	await expect(page.getByRole("menu")).toHaveCount(0);
	await openBotStatus(page);
	const status = page.getByRole("dialog", { name: "助理状态", exact: true });
	await expect(status).toBeVisible();
	const row = status.getByRole("list", { name: "进行中" }).getByRole("button", { name: new RegExp(task.title) });
	await expect(row).toContainText(/进行中.*开始于.*\d{2}:\d{2}/);
	await expect(row.locator("time")).toHaveAttribute("datetime", task.startedAt);
	await expect(status.getByRole("button", { name: "停止任务", exact: true })).toHaveCount(0);
	await page.screenshot({ path: testInfo.outputPath("04-bot-status-running-task.png"), animations: "disabled" });
	await page.locator("nav").getByRole("button", { name: "持续关注", exact: true }).click();
	await page.getByRole("button", { name: new RegExp(task.title) }).click();
	await expect(page).toHaveURL(`/ai?activity=items&focus=${task.id}`);
	const header = page.locator("[data-item-focus] [data-task-chat]");
	await expect(header.getByRole("heading", { name: task.title })).toBeVisible();
	await expect(header.locator("time")).toHaveAttribute("datetime", task.startedAt);
	const trigger = page.getByRole("button", { name: "事项操作", exact: true });
	const menu = page.getByRole("menu", { name: "事项操作", exact: true });
	const pause = menu.getByRole("menuitem", { name: "暂停这件事", exact: true });
	const stop = menu.getByRole("menuitem", { name: "停止这件事", exact: true });
	const resume = menu.getByRole("menuitem", { name: "继续这件事", exact: true });
	await trigger.click();
	await expect(pause).toBeEnabled();
	await expect(stop).toBeEnabled();
	await page.screenshot({ path: testInfo.outputPath("05-task-management.png"), animations: "disabled" });
	await pause.click();
	await expect(menu).toBeHidden();
	await expect.poll(() => task.state).toBe("paused");
	await trigger.click();
	await expect(resume).toBeEnabled();
	await resume.click();
	await expect(menu).toBeHidden();
	await expect.poll(() => task.state).toBe("running");
	await trigger.click();
	await expect(pause).toBeEnabled();
	await stop.click();
	await expect(menu).toBeHidden();
	const confirm = page.getByRole("dialog", { name: "停止这件事" });
	await expect(confirm).toContainText(task.title);
	expect(task.state).toBe("running");
	await confirm.getByRole("button", { name: "停止这件事", exact: true }).click();
	await expect.poll(() => task.state).toBe("cancelled");
});
