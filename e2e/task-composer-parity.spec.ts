import { devices, expect, test } from "@playwright/test";
import type { ItemDetail } from "@yonder/protocol";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";
import { taskModels } from "./fixtures/task-models.ts";

test.use({ ...devices["iPhone 14"], defaultBrowserType: "chromium" });

const task = {
	id: "cnv-synthetic-task",
	source: "conversation",
	title: "验收事项",
	state: "completed",
	botMemberId: bot.id,
	conversationId: "cnv-synthetic-task",
	startedAt: "2026-11-24T00:00:00Z",
	endedAt: "2026-11-24T00:01:00Z",
	failureReason: null,
	result: null,
	instruction: null,
	steps: [],
	cancellable: false,
	pausable: false,
} satisfies ItemDetail;

test("a linked run replies to its original message without a task session or independent model", async ({ page }) => {
	const reply = message("run-01", "检查完成");
	const run: ItemDetail = {
		...task,
		id: "run_network",
		source: "subtask",
		conversationId: conversation.id,
		relatedMessages: [reply],
	};
	await isolateChat(page, { items: [reply] });
	await page.route(`**/v1/items/${run.id}`, (route) => route.fulfill({ json: run }));
	const requests: string[] = [];
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		if (path.includes("/v1/models/task-sessions/") || path === `/v1/items/${run.id}/session`) requests.push(path);
	});
	await page.goto(`/tasks/${run.id}`);
	await expect(page).toHaveURL(`/ai?activity=items&focus=${run.id}`);
	await expect(page.locator("[data-item-focus]").getByText("检查完成")).toBeVisible();
	const input = page.locator("textarea.composer-text");
	await input.fill("继续");
	await expect(input).toHaveAttribute("enterkeyhint", "send");
	await expect(page.locator(".composer-layout").getByRole("button", { name: /^模型 / })).toHaveCount(0);
	const submission = page.waitForRequest(
		(request) => request.method() === "POST" && request.url().endsWith("/messages"),
	);
	await input.press("Enter");
	const request = await submission;
	expect(new URL(request.url()).pathname).toBe(`/v1/conversations/${conversation.id}/messages`);
	expect(request.postDataJSON()).toMatchObject({ body: "继续", replyToId: reply.id });
	expect(requests).toEqual([]);
});

test("a task cannot send to a mismatched original or fallback Bot", async ({ page }) => {
	await isolateChat(page);
	await page.route(`**/v1/items/${task.id}`, (route) => route.fulfill({ json: task }));
	await page.route(`**/v1/items/${task.id}/session`, (route) => route.fulfill({ json: { conversation } }));
	await page.goto(`/tasks/${task.id}`);
	await expect(page.getByText("原助理暂不可用，你仍可查看已有记录。")).toBeVisible();
	await expect(page.locator("textarea.composer-text")).toHaveCount(0);
});

test("an unavailable Bot's run keeps the verified result without opening the primary Bot", async ({ page }) => {
	const run: ItemDetail = {
		...task,
		source: "subtask",
		id: "run_old",
		conversationId: "old",
		botMemberId: "removed",
		result: "历史核对完成",
	};
	await isolateChat(page);
	await page.route(`**/v1/items/${run.id}`, (route) => route.fulfill({ json: run }));
	const requests: string[] = [];
	page.on("request", (request) => {
		if (request.url().endsWith("/session")) requests.push(request.url());
	});
	await page.goto(`/tasks/${run.id}`);
	await expect(page.getByText("原助理暂不可用，你仍可查看已有记录。")).toBeVisible();
	await expect(page.getByText("历史核对完成")).toBeVisible();
	await expect(page.locator("textarea.composer-text")).toHaveCount(0);
	await expect(page).toHaveURL(`/tasks/${run.id}`);
	expect(requests).toEqual([]);
});

test("an unlinked result keeps the input read only and offers a deliberate return to chat", async ({ page }) => {
	const run: ItemDetail = {
		...task,
		source: "schedule_run",
		id: "schedule_run",
		conversationId: conversation.id,
		result: "每日检查完成",
	};
	await isolateChat(page);
	await page.route(`**/v1/items/${run.id}`, (route) => route.fulfill({ json: run }));
	await page.goto(`/tasks/${run.id}`);
	await expect(page.locator("[data-item-focus]").getByText("每日检查完成")).toBeVisible();
	const input = page.locator("textarea.composer-text");
	await expect(input).not.toBeEditable();
	await page.getByRole("button", { name: "返回聊天", exact: true }).click();
	await expect(page).toHaveURL("/ai");
	await expect(input).toBeEditable();
});

test("mobile task and Messages use the same composer affordance, while task sends to itself", async ({
	page,
}, testInfo) => {
	await isolateChat(page, { items: [message("chat-reply-01", "消息示例")] });
	await page.route("**/v1/items/cnv-synthetic-task", (route) => route.fulfill({ json: task }));
	await page.route("**/v1/items/cnv-synthetic-task/session", (route) =>
		route.fulfill({ json: { conversation: { ...conversation, id: task.id, isPrimary: false, title: task.title } } }),
	);
	await page.route("**/v1/conversations/cnv-synthetic-task/messages**", async (route) => {
		if (route.request().method() !== "POST")
			return route.fulfill({ json: { items: [], hasMore: false, nextCursor: null } });
		const payload = route.request().postDataJSON();
		return route.fulfill({
			json: {
				message: {
					...message("task-message-02", payload.body, true),
					conversationId: task.id,
					clientNonce: payload.clientNonce,
				},
				clientNonce: payload.clientNonce,
			},
		});
	});

	await taskModels(page);
	let choice = "mdl_flash";
	let finishSave!: () => void;
	const saving = new Promise<void>((resolve) => {
		finishSave = resolve;
	});
	await page.route(`**/v1/models/task-sessions/${task.id}`, async (route) => {
		if (route.request().method() === "PUT") {
			const body = route.request().postDataJSON();
			expect(body).toEqual({ choice: "mdl_selected", effort: null });
			await saving;
			choice = body.choice;
		}
		return route.fulfill({
			json: { choice, effectiveChoice: choice, effective: { model: choice, providerId: choice, payer: "platform" } },
		});
	});
	const model = page.locator(".composer-layout").getByRole("button", { name: /^模型 / });
	const textbox = page.getByRole("textbox", { name: /^(?:对 .*说点什么|和 .*说…)$/u });
	await page.goto("/messages/main");
	await expect(textbox).toBeVisible();
	await expect(textbox).toHaveAttribute("placeholder", "发消息或按住说话…");
	await page.screenshot({ path: testInfo.outputPath("01-messages-composer.png"), animations: "disabled" });

	await expect(model).toHaveCount(0);
	await page.goto(`/tasks/${task.id}`);
	await expect(textbox).toBeVisible();
	await expect(textbox).toHaveAttribute("placeholder", "发消息或按住说话…");
	await page.screenshot({ path: testInfo.outputPath("02-task-composer.png"), animations: "disabled" });
	await textbox.fill("只在这个事项中记录");
	await expect(model).toHaveText("小未智能调度");
	await model.click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(page.getByRole("menuitemradio", { name: "小未智能调度" })).toBeChecked();
	await expect(page.getByRole("menuitemradio", { name: /DeepSeek|GLM/ })).toHaveCount(0);
	await page.getByRole("menuitemradio", { name: "Test Reasoner" }).click();
	const attach = page.locator(".composer-add > button");
	try {
		await expect(attach).toBeDisabled();
		await textbox.press("Enter");
		await expect(textbox).toHaveValue("只在这个事项中记录");
	} finally {
		finishSave();
	}
	await expect(model).toHaveText("Test Reasoner");
	await expect(attach).toBeEnabled();
	const submission = page.waitForRequest(
		(request) =>
			request.method() === "POST" && new URL(request.url()).pathname.endsWith(`/conversations/${task.id}/messages`),
	);
	await textbox.press("Enter");
	expect((await submission).postDataJSON()).toMatchObject({ body: "只在这个事项中记录" });
});

test("the 320px phone composer keeps dictation within the editor", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 320, height: 700 });
	await isolateChat(page, { items: [message("chat-reply-01", "消息示例")] });
	await page.goto("/messages/main");
	const hint = page.locator(".composer-text-hold-hint");
	await expect(hint).toHaveCount(0);
	const textbox = page.getByRole("textbox", { name: /^和 界面验收/u });
	await expect(textbox).toHaveAttribute("data-text-hold", "true");
	await expect(textbox).toHaveAccessibleDescription("松手发送，上移取消");
	await expect(textbox).toHaveAttribute("placeholder", "发消息或按住说话…");
	const viewport = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(viewport).toBe(320);
	await page.screenshot({ path: testInfo.outputPath("03-mobile-dictation-320.png"), animations: "disabled" });
});
