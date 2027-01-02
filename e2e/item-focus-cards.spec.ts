import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { ItemDetail, Message } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotStatus } from "./chat-fixture.ts";
import { authDevices, authMessage, authRequest, settleQuestion, timedCard } from "./fixtures/interaction-cards.ts";
import { linkedReply } from "./fixtures/task-links.ts";

test.use({ viewport: { width: 1180, height: 760 }, reducedMotion: "reduce" });
async function open(page: Page, card: Message, extra: Message[] = [], setup?: () => Promise<void>) {
	const ask = message("ask-01", "帮我规划周末。", true);
	const id = "task-01";
	const title = "周末安排";
	const linked = { ...linkedReply(ask, { kind: "item", id, title }), body: "我先核对一下行程。" };
	const history = [ask, linked, card];
	const chat = await isolateChat(page, { items: [...history, ...extra] });
	const item: ItemDetail = {
		id,
		title,
		source: "subtask",
		state: "waiting_user",
		botMemberId: bot.id,
		conversationId: conversation.id,
		startedAt: ask.createdAt,
		endedAt: card.createdAt,
		instruction: null,
		result: null,
		failureReason: null,
		relatedMessages: history,
		steps: [],
		cancellable: true,
		pausable: false,
	};
	await page.route(`**/v1/items/${id}`, (r) => r.fulfill({ json: item }));
	await setup?.();
	if (card.questionCard) {
		await page.route(`**/v1/bots/${bot.id}/status?**`, (r) =>
			r.fulfill({ json: { items: [item], activity: [], pending: [] } }),
		);
		await page.goto("/ai");
		await openBotStatus(page);
		await page
			.getByRole("list", { name: "需要你处理" })
			.getByRole("button", { name: /周末安排.*等你确认/ })
			.click();
	} else await page.goto(`/ai?focus=${id}`);
	const focus = page.locator("[data-item-focus]");
	await expect(focus.locator("[data-task-chat]").getByRole("heading", { name: title })).toBeVisible();
	await expect(focus.getByText("我先核对一下行程。")).toBeVisible();
	return { chat, item, focus, source: focus.locator(`[data-message-id="${card.id}"]`) };
}
test("the original permission card is actionable without body text", async ({ page }, info) => {
	const confirms: unknown[] = [];
	const { source, focus } = await open(page, { ...authMessage, createdAt: message("msg-04", "").createdAt }, [], () =>
		page.route("**/v1/connector-requests/interaction-request**", (r) => {
			const path = new URL(r.request().url()).pathname;
			if (path.endsWith("/devices")) return r.fulfill({ json: { items: authDevices.slice(0, 2) } });
			if (path.endsWith("/confirm")) {
				confirms.push(r.request().postDataJSON());
				return r.fulfill({
					json: { ...authRequest, state: "dispatched", deviceId: authDevices[0]?.id, deviceName: authDevices[0]?.name },
				});
			}
			return r.fulfill({ json: authRequest });
		}),
	);
	await expect(page.locator('[role="log"]').getByRole("radio", { name: "MacBook Pro", exact: true })).toHaveCount(1);
	await page.screenshot({ path: info.outputPath("permission.png") });
	await source.getByRole("radio", { name: "MacBook Pro", exact: true }).check({ timeout: 5000 });
	expect(confirms).toEqual([]);
	await page.screenshot({ path: info.outputPath("permission-selected.png") });
	await source.getByRole("button", { name: "允许", exact: true }).click();
	await expect(source.getByRole("status", { name: "等待设备完成授权" })).toBeVisible();
	await page.screenshot({ path: info.outputPath("permission-sent.png") });
	await expect.poll(() => confirms).toEqual([{ connectorIds: ["local-files"], deviceId: authDevices[0]?.id }]);
	await expect(focus.locator("[data-message-reference]")).toHaveCount(0);
});
test("one answer refreshes the original card, task and activity without a socket event", async ({ page }, info) => {
	const card = timedCard(new Date(Date.now() + 120000).toISOString(), "open");
	if (card.questionCard) delete card.questionCard.deadlineAt;
	const actions: unknown[] = [];
	const { source, focus, item } = await open(page, card);
	await page.route(`**/v1/messages/${card.id}/question`, (r) => {
		if (r.request().method() === "GET") return r.fulfill({ json: card });
		const action = r.request().postDataJSON();
		actions.push(action);
		const result = settleQuestion(card, action);
		item.state = "running";
		item.endedAt = null;
		item.relatedMessages = item.relatedMessages?.map((row) => (row.id === card.id ? result.card : row)) ?? [];
		if (result.message) item.relatedMessages.push(result.message);
		return r.fulfill({ json: result });
	});

	await expect(source.getByRole("button", { name: /^(回复|跳过|提交)$/ })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("question.png") });
	await source.getByText("市集路线", { exact: true }).click({ timeout: 5000 });
	await expect.poll(() => actions.length).toEqual(1);
	await expect(focus.locator("[data-task-chat]")).toContainText("进行中");
	await expect(source.getByRole("radio", { name: "市集路线" })).toBeChecked();
	await expect(source.getByRole("radio", { name: "河畔路线" })).toBeDisabled();
	await expect(focus.locator(`[data-message-id="${card.id}-reply-10"]`)).toHaveCount(0);
	await expect(focus.getByText("市集路线", { exact: true })).toHaveCount(1);
	await page.screenshot({ path: info.outputPath("question-sent.png") });
	expect(actions[0]).toMatchObject({
		action: "answer",
		answers: [{ questionId: "timed-route", optionIds: ["market"] }],
	});
	await expect(focus.locator("[data-message-reference]")).toHaveCount(0);
	await page.goBack();
	await expect(page.getByRole("list", { name: "进行中" }).getByRole("button", { name: /周末安排/ })).toBeVisible();
	await expect(page.getByRole("list", { name: "需要你处理" })).toHaveCount(0);
	expect(actions).toHaveLength(1);
});
const legacy = { ...message("options-03", "选哪条路线？"), options: ["河畔", "市集"] };
test("a live legacy choice uses the same reply nonce in focus", async ({ page }, info) => {
	const { chat, source } = await open(page, legacy);
	await page.screenshot({ path: info.outputPath("options.png") });
	await source.getByRole("button", { name: "河畔" }).click({ timeout: 5000 });
	await expect.poll(() => chat.sent).toEqual([{ type: "text", body: "河畔", clientNonce: "option:options-03" }]);
});
test("a collapsed later reply never reopens old choices", async ({ page }) => {
	const { source } = await open(page, legacy, [message("later-04", "不用选了。", true)]);
	await expect(source.getByRole("button", { name: "河畔" })).toBeDisabled();
});
