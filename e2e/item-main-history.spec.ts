import { expect, test } from "@playwright/test";
import type { ItemDetail, SendMessageRequest } from "@yonder/protocol";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";

test("a private item's correction and reply survive projection, replay, restart and a main chat quote", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1560, height: 760 });
	const task: ItemDetail = {
		id: "item-review",
		source: "conversation",
		title: "整理操作步骤",
		state: "completed",
		botMemberId: bot.id,
		conversationId: "item-review",
		startedAt: "2026-11-15T00:00:00Z",
		endedAt: "2026-11-15T00:00:04Z",
		failureReason: null,
		result: null,
		instruction: null,
		steps: [],
		cancellable: false,
		pausable: false,
	};
	const session = { ...conversation, id: task.id, isPrimary: false, pinned: false, title: task.title };
	const correction = {
		...message("correction-02", "请改用命令行，停止之前的图形界面操作。", true),
		clientNonce: "original-nonce",
	};
	const reply = message("reply-03", "已停止原来的操作，改用命令行。");
	const original = [correction, reply].map((row) => ({ ...row, conversationId: session.id }));
	const main = [message("main-01", "我正在检查可用的操作方式。")];
	const api = await isolateChat(page, { items: main });
	await page.route(`**/v1/items/${task.id}`, (r) => r.fulfill({ json: task }));
	await page.route(`**/v1/items/${task.id}/session`, (r) => r.fulfill({ json: { conversation: session } }));
	await page.route(`**/v1/conversations/${session.id}/messages**`, (r) =>
		r.fulfill({ json: { items: original, hasMore: false, nextCursor: null } }),
	);
	const pair = async () => {
		for (const row of [correction, reply]) {
			const bubble = page.getByRole("log").locator(`[data-message-id="${row.id}"]`);
			await expect(bubble).toHaveCount(1);
			await expect(bubble).toContainText(row.body ?? "");
		}
	};
	const persisted = (count: number) =>
		expect
			.poll(() =>
				page.evaluate(
					() =>
						Object.keys(localStorage).filter(
							(key) =>
								key.startsWith("yonder.yonder.query-cache") && localStorage.getItem(key)?.includes("original-nonce"),
						).length,
				),
			)
			.toBe(count);
	await page.goto(`/tasks/${task.id}`);
	await pair();
	await persisted(1);
	await page.screenshot({ path: info.outputPath("item.png"), animations: "disabled" });
	await page.goto("/ai");
	await expect(page.getByText(main[0]?.body ?? "")).toBeVisible();
	await expect.poll(api.connected).toBe(true);
	for (const row of original) api.create(row);
	await expect(page.locator('[data-message-id="correction-02"]')).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("main-before.png"), animations: "disabled" });
	for (const row of [correction, reply]) {
		api.create(row);
		api.create(row);
	}
	await pair();
	await page.screenshot({ path: info.outputPath("main.png"), animations: "disabled" });
	await persisted(2);
	const offline = "**/v1/conversations/*/messages**";
	await page.route(offline, (r) => r.abort("internetdisconnected"));
	await page.reload();
	await pair();
	await page.goto(`/tasks/${task.id}`);
	await pair();
	await page.unroute(offline);
	main.push(correction, reply);
	await page.goto("/ai");
	await pair();
	const row = page.locator('[data-message-id="reply-03"]');
	await row.locator(".message-bubble").hover();
	await row.getByRole("button", { name: "回复", exact: true }).click();
	await page.getByRole("textbox", { name: /^(?:对 .*说点什么|和 .*说…|发消息)$/u }).fill("按这个方案继续。");
	await page.getByRole("button", { name: "发送", exact: true }).click();
	await expect
		.poll(() => api.sent)
		.toEqual([
			expect.objectContaining({ replyToId: reply.id, body: "按这个方案继续。" } satisfies Partial<SendMessageRequest>),
		]);
});
