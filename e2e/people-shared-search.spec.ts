import { devices, expect, test } from "@playwright/test";
import type { Message } from "@yonder/protocol";
import { conversation, isolateChat, message, person } from "./chat-fixture.ts";

const friend = { ...person, id: "friend-lin", displayName: "林晓", handle: "linxiao" };
const delegatedByBot = { id: "example-agent", name: "小远" };
const dialogue = {
	...conversation,
	id: "weekend",
	isPrimary: false,
	members: [person, friend].map((m) => ({ ...m, memberId: m.id })),
};
const visit = (id: string, body: string, extra: Partial<Message> = {}): Message => ({
	...message(id, body, true),
	conversationId: dialogue.id,
	senderId: friend.id,
	createdAt: "2026-12-26T08:34:00Z",
	...extra,
});
const minutes = visit("shared-01", "东湖绿道沿湖路段开放，周六九点在北门集合。", {
	sharedMinutes: { title: "骑行路线踏勘", authorName: "周远", startedAt: Date.UTC(2026, 11, 24, 4), endedAt: null },
});
const history = visit("shared-02", "陈悦：我带补给。\n周远：安全帽记得带上。", {
	forwardedMessages: [
		{ senderName: "陈悦", body: "我带补给。", attachmentIds: [], createdAt: minutes.createdAt },
		{ senderName: "周远", body: "安全帽记得带上。", attachmentIds: [], createdAt: minutes.createdAt, delegatedByBot },
	],
});
const delegated = visit("shared-03", "[AI 代发]\n明天出门前我们再确认一下天气。", { delegatedByBot });
const items = [minutes, history, delegated];
for (const width of [390, 1200]) {
	test.describe(`Shared chat history at ${width}`, () => {
		test.use({
			...(width === 390 ? { isMobile: true, hasTouch: true, userAgent: devices["iPhone 13"].userAgent } : {}),
			viewport: { width, height: 844 },
			deviceScaleFactor: 1,
			locale: "zh-CN",
			reducedMotion: "reduce",
		});
		test("find the recording by source and jump to the original shared card", async ({ page }, info) => {
			await isolateChat(page);
			await page.route("**/v1/contacts", (r) => r.fulfill({ json: { items: [friend] } }));
			await page.route("**/v1/conversations", (r) =>
				r.fulfill({
					json: { items: [conversation, { ...dialogue, lastMessageAt: delegated.createdAt, lastMessage: delegated }] },
				}),
			);
			await page.route("**/v1/conversations/weekend/messages*", (r) =>
				r.fulfill({ json: { items, nextCursor: null, hasMore: false } }),
			);
			await page.goto("/people/weekend");
			const card = page.getByText("录音纪要 · 骑行路线踏勘", { exact: true }).first();
			await expect(card).toBeVisible({ timeout: 5000 });
			await expect(page.getByText("AI 代发 · 小远", { exact: true })).toBeVisible();
			await expect(page.locator('[data-message-id="shared-03"]')).not.toContainText("[AI 代发]");
			await expect(page.getByText(/周远 · AI 代发 · 安全帽/)).toBeVisible();
			await page.screenshot({ path: info.outputPath("conversation.png") });
			await page.getByRole("button", { name: "查找聊天记录", exact: true }).click({ timeout: 2000 });
			const panel = page.getByRole("dialog", { name: "查找聊天记录" });
			await panel.getByRole("button", { name: "纪要", exact: true }).click();
			await panel.getByRole("searchbox").fill("周远");
			await expect(panel.getByRole("status")).toContainText("找到 1 条");
			await page.screenshot({ path: info.outputPath("minutes.png") });
			await panel.getByRole("button", { name: "记录", exact: true }).click();
			await expect(panel.getByText(/安全帽/)).toBeVisible();
			await panel.getByRole("button", { name: "纪要", exact: true }).click();
			await panel.getByRole("button", { name: /东湖绿道/ }).click();
			await expect(panel).toBeHidden();
			await page.getByRole("button", { name: "录音纪要 · 骑行路线踏勘", exact: true }).click();
			await expect(page.getByRole("button", { name: "引用文字问我的 Bot" })).toBeVisible();
		});
	});
}
