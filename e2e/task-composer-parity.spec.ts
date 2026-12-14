import { devices, expect, test } from "@playwright/test";
import type { ItemDetail } from "@yonder/protocol";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";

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

test("a run in an existing chat never requests independent task model settings", async ({ page }) => {
	const chat = { ...conversation, id: "cnv_existing" };
	const run = { ...task, id: "run_network", conversationId: chat.id };
	await isolateChat(page, { items: [] });
	await page.route(`**/v1/items/${run.id}`, (route) => route.fulfill({ json: run }));
	await page.route(`**/v1/items/${run.id}/session`, (route) => route.fulfill({ json: { conversation: chat } }));
	await page.route(`**/v1/conversations/${chat.id}/messages**`, (route) =>
		route.fulfill({
			json: {
				items: [{ ...message("run-01", "检查完成"), conversationId: chat.id }],
				hasMore: false,
				nextCursor: null,
			},
		}),
	);
	const requests: string[] = [];
	page.on("request", (request) => {
		if (request.url().includes("/v1/models/task-sessions/")) requests.push(request.url());
	});
	await page.goto(`/tasks/${run.id}`);
	await expect(page.getByText("检查完成")).toBeVisible();
	await page.locator("textarea.composer-text").fill("继续");
	await expect(page.getByRole("button", { name: "发送", exact: true })).toBeEnabled();
	await expect(page.locator(".composer-layout").getByRole("button", { name: /^模型 / })).toHaveCount(0);
	expect(requests).toEqual([]);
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

	const choices = [
		{ id: "mdl_flash", name: "DeepSeek Flash", enabled: true, isDefault: true, efforts: ["low", "high"] },
		{ id: "mdl_glm", name: "GLM Flash", enabled: true, isDefault: false, efforts: ["high"] },
	];
	await page.route("**/v1/providers", (route) => route.fulfill({ json: { items: [], platformModels: choices } }));
	let choice = "mdl_flash";
	let finishSave!: () => void;
	const saving = new Promise<void>((resolve) => {
		finishSave = resolve;
	});
	await page.route(`**/v1/models/task-sessions/${task.id}`, async (route) => {
		if (route.request().method() === "PUT") {
			const body = route.request().postDataJSON();
			expect(body).toEqual({ choice: "mdl_glm", effort: null });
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
	await expect(model).toHaveText("DeepSeek Flash");
	await model.click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await page.getByRole("menuitemradio", { name: "GLM Flash" }).click();
	const send = page.getByRole("button", { name: "发送" });
	try {
		await expect(send).toBeDisabled();
		await expect(textbox).toHaveValue("只在这个事项中记录");
	} finally {
		finishSave();
	}
	await expect(model).toHaveText("GLM Flash");
	await expect(send).toBeEnabled();
	const submission = page.waitForRequest(
		(request) =>
			request.method() === "POST" && new URL(request.url()).pathname.endsWith(`/conversations/${task.id}/messages`),
	);
	await send.click();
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
	await expect(textbox).toHaveAccessibleDescription("松手发送文字，识别失败时发送语音，上移取消");
	await expect(textbox).toHaveAttribute("placeholder", "发消息或按住说话…");
	const viewport = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(viewport).toBe(320);
	await page.screenshot({ path: testInfo.outputPath("03-mobile-dictation-320.png"), animations: "disabled" });
});
