import { devices, expect, type Page, test } from "@playwright/test";
import type { Message, Run } from "@yonder/protocol";
import { conversation, isolateChat, message, person } from "./chat-fixture.ts";

const first = "请整理这周已经发布的版本。";
const early = "也把移动端的版本列出来。";
const late = "接下来再核对测试版。";
const combined = "本周发布的桌面和移动端版本都已整理。";
const partial = "本周已发布桌面客户端。";
const firstReply = `${partial}正式渠道目前有两个版本。`;
const secondReply = "测试版已核对，包含两项更新。";
const chatPath = `/messages/${conversation.id}`;

function botReply(id: string, userMessageId: string, status: Run["status"]): Message & { run: Run } {
	return {
		...message(id, "", false, true),
		run: { id: `run-${id}`, conversationId: conversation.id, messageId: id, userMessageId, status },
	};
}

async function openChat(page: Page) {
	const history: Message[] = [];
	const api = await isolateChat(page, { items: history });
	await page.goto(chatPath);
	const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
	const log = page.getByRole("log");
	await expect(input).toBeVisible();
	await expect.poll(api.connected).toBe(true);
	return {
		api,
		history,
		log,
		entry: (id: string) => log.locator(`[data-message-id="${id}"]`),
		quote: (id: string) => log.locator(`[data-message-id="${id}"] [data-message-quote]`),
		order: () =>
			log
				.locator("article[data-message-id]")
				.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-message-id"))),
		async send(body: string, id: string) {
			await input.fill(body);
			await input.press("Enter");
			await expect(log.locator(`[data-message-id="${id}"]`)).toContainText(body);
		},
	};
}

test("a follow-up before any reply text gets one answer after both user messages", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const { api, history, log, entry, order, send } = await openChat(page);
	await send(first, "sent-11");
	const reply = botReply("z-bot-reply-11", "sent-11", "running");
	history.push(reply);
	api.create(reply);
	await expect(log.locator("[data-bot-waiting]")).toBeVisible();
	await expect(entry(reply.id)).toHaveCount(0);

	await send(early, "sent-12");
	const absorbed = botReply("z-absorbed-reply-12", "sent-12", "queued");
	history.push(absorbed);
	api.create(absorbed);
	api.update(
		Object.assign(reply, {
			body: combined,
			createdAt: "2026-11-15T00:00:13Z",
			streaming: false,
			version: 2,
			run: { ...reply.run, status: "completed" },
		}),
	);
	api.update(Object.assign(absorbed, { streaming: false, version: 2, run: { ...absorbed.run, status: "completed" } }));
	await expect(entry(reply.id).locator(".message-bubble-incoming")).toHaveText(combined);
	await expect.poll(order).toEqual(["sent-11", "sent-12", reply.id]);
	await expect(entry(absorbed.id)).toHaveCount(0);
	await expect(log.locator(".message-bubble-incoming")).toHaveCount(1);
	await page.screenshot({ path: testInfo.outputPath("before-reply-one-answer.png"), animations: "disabled" });
});

test.describe("phone", () => {
	const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = devices["iPhone 13"];
	test.use({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor });

	test("a follow-up during reply text keeps both answers with the first linked to its question, including after reconnect", async ({
		page,
	}, testInfo) => {
		const { api, history, entry, quote, order, send } = await openChat(page);
		await send(first, "sent-11");
		const reply = botReply("z-bot-reply-11", "sent-11", "running");
		Object.assign(reply, { body: partial });
		history.push(reply);
		api.create(reply);
		await expect(entry(reply.id).locator(".message-bubble-incoming")).toHaveText(partial);
		await expect.poll(order).toEqual(["sent-11", reply.id]);

		await send(late, "sent-12");
		api.update(
			Object.assign(reply, {
				createdAt: "2026-11-15T00:00:13Z",
				replyToId: "sent-11",
				replyTo: { id: "sent-11", senderId: person.id, snippet: first },
				version: 2,
			}),
		);
		await expect(entry(reply.id).locator(".message-bubble-incoming")).toHaveText(partial);
		await expect.poll(order).toEqual(["sent-11", "sent-12", reply.id]);
		await expect(quote(reply.id)).toContainText(first);
		await expect(page.locator("[data-chat-agent-title]").getByRole("status")).toHaveText("正在输入");
		await page.screenshot({
			path: testInfo.outputPath("during-reply-still-streaming.png"),
			animations: "disabled",
			scale: "css",
		});
		api.update(
			Object.assign(reply, {
				body: firstReply,
				streaming: false,
				version: 3,
				run: { ...reply.run, status: "completed" },
			}),
		);
		await expect(entry(reply.id).locator(".message-bubble-incoming")).toHaveText(firstReply);
		await expect.poll(order).toEqual(["sent-11", "sent-12", reply.id]);

		const next = botReply("z-bot-reply-14", "sent-12", "completed");
		const refreshed = page.waitForResponse(
			(response) =>
				response.ok() &&
				response.request().method() === "GET" &&
				new URL(response.url()).pathname === `/v1/conversations/${conversation.id}/messages`,
		);
		await api.disconnect();
		history.push({ ...next, body: secondReply, streaming: false });
		await refreshed;
		await expect.poll(api.connected).toBe(true);
		await expect(entry(next.id).locator(".message-bubble-incoming")).toHaveText(secondReply);
		await expect.poll(order).toEqual(["sent-11", "sent-12", reply.id, next.id]);
		await expect(quote(reply.id)).toContainText(first);
		await expect(quote(next.id)).toHaveCount(0);
		await page.screenshot({
			path: testInfo.outputPath("during-reply-quote-after-reconnect.png"),
			animations: "disabled",
			scale: "css",
		});
		await quote(reply.id).tap();
		await page.getByRole("button", { name: "定位到聊天位置" }).tap();
		await expect(entry("sent-11")).toHaveAttribute("data-message-highlighted");
	});
});
