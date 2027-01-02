import { expect, test } from "@playwright/test";
import type { QuestionCardAction } from "@yonder/protocol";
import { isolateChat, message } from "./chat-fixture.ts";
import {
	authDevices,
	authMessage,
	authRequest,
	cardPhoto,
	cardPhotoPath,
	longDeviceName,
	settleQuestion,
	surveyCard,
	timedCard,
} from "./fixtures/interaction-cards.ts";

test("the device picker wraps names, scrolls and takes consent only after choosing", async ({ page }, info) => {
	await isolateChat(page, {
		items: [message("interaction-input-01", "帮我在电脑上找那份周末计划。", true), authMessage],
	});
	let view = { ...authRequest };
	const confirms: unknown[] = [];
	await page.route("**/v1/connector-requests/interaction-request**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith("/devices")) return route.fulfill({ json: { items: authDevices } });
		if (path.endsWith("/confirm")) {
			const input = route.request().postDataJSON();
			confirms.push(input);
			const device = authDevices.find((item) => item.id === input.deviceId);
			view = { ...view, state: "dispatched", deviceId: device?.id ?? "", deviceName: device?.name ?? "" };
		}
		return route.fulfill({ json: view });
	});
	await page.goto("/messages/main");
	const card = page.locator('[data-message-id="interaction-auth-02"] [data-interaction-card]');
	const list = card.locator("fieldset.interaction-card-device-list");
	const mac = list.getByRole("radio", { name: "MacBook Pro", exact: true });
	const longDevice = list.getByRole("radio", { name: longDeviceName, exact: true });
	await expect(list.getByRole("radio", { name: "离线的 Mac" })).toHaveCount(0);
	await expect(card.getByRole("button", { name: "允许", exact: true })).toHaveCount(0);
	await mac.check();
	await mac.press("ArrowDown");
	await expect(longDevice).toBeChecked();
	await expect(mac).not.toBeChecked();
	await expect(list).toBeVisible();
	await expect(card.getByText(`允许读取 ${longDeviceName} 上的文件？`, { exact: true })).toBeVisible();
	await expect(card.getByText("用于查找周末计划，权限覆盖该系统账号可访问的全部文件，直至你撤回。")).toBeVisible();
	expect(confirms).toEqual([]);
	const longLabel = list.getByText(longDeviceName, { exact: true });
	expect(
		await longLabel.evaluate((label) => {
			const range = document.createRange();
			range.selectNodeContents(label);
			return range.getClientRects().length;
		}),
	).toBeGreaterThan(1);
	await list.hover();
	await page.mouse.wheel(0, 650);
	await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
	expect(await list.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
	await card.screenshot({ path: info.outputPath("authorize-device.png"), animations: "disabled" });
	await card.getByRole("button", { name: "允许", exact: true }).click();
	await expect(card.getByRole("status", { name: "等待设备完成授权" })).toBeVisible();
	expect(confirms).toEqual([{ connectorIds: ["local-files"], deviceId: authDevices[1]?.id }]);
});

test.describe("mobile survey", () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
	test("an image opens separately, one tap advances, and skipping the survey requires confirmation", async ({
		page,
	}) => {
		const survey = structuredClone(surveyCard);
		const first = survey.questionCard?.questions[0];
		const riverside = first?.options?.find((option) => option.id === "riverside");
		if (!first || !riverside) throw new Error("Missing route option");
		delete first.imageId;
		riverside.imageId = cardPhoto.id;
		const actions: QuestionCardAction[] = [];
		await isolateChat(page, { items: [survey] });
		await page.route(`**/v1/attachments/${cardPhoto.id}/content`, (route) =>
			route.fulfill({ path: cardPhotoPath, contentType: cardPhoto.mimeType }),
		);
		await page.route(`**/v1/messages/${survey.id}/question`, (route) => {
			const action = route.request().postDataJSON() as QuestionCardAction;
			actions.push(action);
			return route.fulfill({ json: settleQuestion(survey, action) });
		});
		await page.goto("/messages/main");
		const card = page.locator(`[data-message-id="${survey.id}"] [data-interaction-card]`);
		await card.getByRole("img", { name: cardPhoto.name }).tap();
		const preview = page.locator(".photo-viewer.attachment-preview-layer");
		await expect(preview.getByRole("img", { name: cardPhoto.name })).toBeVisible();
		await preview.getByRole("button", { name: "关闭预览", exact: true }).tap();
		await expect(preview).toHaveCount(0);
		await expect(card.getByText("1 / 3")).toBeVisible();
		await expect(card.getByRole("radio", { checked: true })).toHaveCount(0);
		await card.getByText("老城河畔", { exact: true }).tap();
		await expect(card.getByText("2 / 3")).toBeVisible();
		const skip = card.getByRole("button", { name: "跳过", exact: true });
		await skip.tap();
		const confirm = page.getByRole("dialog", { name: "跳过这张卡的所有问题？" });
		await confirm.getByRole("button", { name: "取消" }).tap();
		await card.getByRole("button", { name: "上一题" }).tap();
		await expect(card.getByRole("radio", { name: "老城河畔" })).toBeChecked();
		await skip.tap();
		await expect(confirm).toBeVisible();
		expect(actions).toEqual([]);
		await confirm.getByRole("button", { name: "全部跳过" }).tap();
		await expect(card.getByText("已跳过")).toBeVisible();
		expect(actions).toEqual([{ action: "skip", version: 1, clientNonce: expect.any(String) }]);
	});

	test("restores a survey draft, retries once and keeps all answers on the original card", async ({ page }, info) => {
		const items = [message("interaction-input-03", "想安排一个轻松的周末。", true), surveyCard];
		const { sent } = await isolateChat(page, { items });
		await page.route(`**/v1/attachments/${cardPhoto.id}/content`, (route) =>
			route.fulfill({ path: cardPhotoPath, contentType: cardPhoto.mimeType }),
		);
		const attempts: QuestionCardAction[] = [];
		await page.route(`**/v1/messages/${surveyCard.id}/question`, async (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: items[1] });
			const action = route.request().postDataJSON() as QuestionCardAction;
			attempts.push(action);
			if (attempts.length === 1)
				return route.fulfill({ status: 502, json: { error: { code: "internal", message: "retry fixture" } } });
			const result = settleQuestion(surveyCard, action);
			items[1] = result.card;
			if (result.message) items.push(result.message);
			return route.fulfill({ json: result });
		});
		await page.goto("/messages/main");
		const card = page.locator(`[data-message-id="${surveyCard.id}"] [data-interaction-card]`);
		const next = card.getByRole("button", { name: "下一题" });
		const back = card.getByRole("button", { name: "上一题" });
		const custom = card.getByRole("textbox", { name: "说说你的想法" });
		const skip = card.getByRole("button", { name: "跳过", exact: true });
		await expect(card.getByText("1 / 3")).toBeVisible();
		await expect(back).toBeDisabled();
		await expect(skip).toBeVisible();
		await expect(card.getByRole("button", { name: "回复" })).toHaveCount(0);
		await expect(card.getByRole("radio", { checked: true })).toHaveCount(0);
		await expect
			.poll(() => card.getByRole("img").evaluate((image) => (image as HTMLImageElement).naturalWidth))
			.toBeGreaterThan(0);
		await expect(next).toBeDisabled();
		await card.screenshot({ path: info.outputPath("survey-prompt.png"), animations: "disabled" });
		await card.getByText("说说你的想法", { exact: true }).tap();
		await expect(custom).toBeFocused();
		await expect(custom).toHaveAttribute("placeholder", "说说你的想法");
		await custom.fill("先去河畔的早餐铺");
		await next.tap();
		await expect(card.getByText("2 / 3")).toBeVisible();
		await expect(card.getByText("多选", { exact: true })).toBeVisible();
		await card.getByText("步行路线", { exact: true }).tap();
		await card.getByText("大致预算", { exact: true }).tap();
		await card.getByText("说说你的想法", { exact: true }).tap();
		await expect(custom).toBeFocused();
		await expect(custom).toHaveAttribute("placeholder", "说说你的想法");
		await expect(next).toBeDisabled();
		await custom.fill("带孩子，少走台阶");
		await back.tap();
		await expect(custom).toHaveValue("先去河畔的早餐铺");
		await next.tap();
		await expect(card.getByRole("checkbox", { name: "大致预算" })).toBeChecked();
		await expect(custom).toHaveValue("带孩子，少走台阶");
		await next.tap();
		await expect(card.getByText("3 / 3")).toBeVisible();
		await card.getByRole("textbox").fill("晚上七点前回家");
		await expect(next).toBeDisabled();
		expect(attempts).toHaveLength(0);
		// The answer draft is written to IndexedDB asynchronously; a reload before that write commits
		// loses it, which is a test race rather than the card forgetting the answer.
		await expect
			.poll(() =>
				page.evaluate(async (key) => {
					const db = await new Promise<IDBDatabase>((resolve) => {
						const request = indexedDB.open("yonder-chat", 1);
						request.onsuccess = () => resolve(request.result);
					});
					return new Promise<string | undefined>((resolve) => {
						const request = db.transaction("records").objectStore("records").get(key);
						request.onsuccess = () => {
							const draft = request.result as { answers?: Record<string, { text?: string }> } | undefined;
							resolve(draft?.answers?.notes?.text);
						};
					});
				}, "question:chat-person:chat-route-check:interaction-survey-04"),
			)
			.toBe("晚上七点前回家");
		await page.reload();
		await expect(card.getByText("3 / 3")).toBeVisible();
		await expect(card.getByRole("textbox")).toHaveValue("晚上七点前回家");
		await card.getByRole("button", { name: "提交" }).tap();
		await expect(card.getByRole("alert")).toContainText("答复发送失败");
		await expect(card.getByRole("textbox")).toHaveValue("晚上七点前回家");
		await card.getByRole("button", { name: "重试" }).tap();
		await expect(card.getByText("已回答 3 个问题")).toBeVisible();
		expect(attempts).toHaveLength(2);
		expect(attempts[1]).toEqual(attempts[0]);
		expect(attempts[0]).toMatchObject({
			action: "answer",
			answers: [
				{ questionId: "route", text: "先去河畔的早餐铺" },
				{ questionId: "preferences", optionIds: ["walking", "budget"], text: "带孩子，少走台阶" },
				{ questionId: "notes", text: "晚上七点前回家" },
			],
		});
		await expect(card.getByText("晚上七点前回家")).toBeVisible();
		await expect(skip).toHaveCount(0);
		await expect(card.getByRole("textbox")).toHaveCount(0);
		await back.tap();
		await expect(card.getByText("2 / 3")).toBeVisible();
		for (const name of ["步行路线", "大致预算", "带孩子，少走台阶"]) {
			const choice = card.getByRole("checkbox", { name });
			await expect(choice).toBeChecked();
			await expect(choice).toBeDisabled();
		}
		await expect(card.getByRole("checkbox", { name: "餐厅推荐" })).not.toBeChecked();
		await back.tap();
		await expect(card.getByText("先去河畔的早餐铺")).toBeVisible();
		await expect(back).toBeDisabled();
		await next.tap();
		await expect(card.getByText("带孩子，少走台阶")).toBeVisible();
		const reply = page.locator(`[data-message-id="${surveyCard.id}-reply-10"]`);
		await expect(reply).toHaveCount(0);
		await page.reload();
		await expect(card.getByText("已回答 3 个问题")).toBeVisible();
		await expect(card.getByText("晚上七点前回家")).toBeVisible();
		await expect(reply).toHaveCount(0);
		await expect(page.locator('[data-message-sender="self"]')).toHaveCount(1);
		expect(attempts).toHaveLength(2);
		expect(sent).toEqual([]);
		await expect
			.poll(() => page.locator('[data-page-layer="detail"]').evaluate((panel) => getComputedStyle(panel).transform))
			.toBe("none");
		await page.screenshot({ path: info.outputPath("survey-answered.png"), animations: "disabled" });
	});
});

test("the countdown never submits a draft, while a later reply remains possible", async ({ page }, info) => {
	await page.clock.install();
	const deadline = new Date(Date.now() + 45_000).toISOString();
	const timed = timedCard(deadline);
	// Older cards sometimes explicitly disabled the free-text option.
	for (const prompt of timed.questionCard?.questions ?? []) prompt.allowCustom = false;
	const items = [message("interaction-input-05", "先给我选条周末路线。", true), timed];
	const chat = await isolateChat(page, { items });
	const actions: QuestionCardAction[] = [];
	await page.route(`**/v1/messages/${timed.id}/question`, async (route) => {
		const action = route.request().postDataJSON() as QuestionCardAction;
		actions.push(action);
		const result = settleQuestion(timedCard(deadline, "open"), action, true);
		return route.fulfill({ json: result });
	});
	await page.goto("/messages/main");
	const card = page.locator(`[data-message-id="${timed.id}"] [data-interaction-card]`);
	await expect(card.getByRole("timer")).toBeVisible();
	const composer = page.locator("textarea").first();
	await expect(composer).toBeEditable();
	await card.getByText("说说你的想法", { exact: true }).click();
	const custom = card.getByRole("textbox");
	await expect(custom).toHaveAttribute("placeholder", "说说你的想法");
	await custom.fill("两条路线都留");
	await page.clock.fastForward(46_000);
	await expect(card.getByText("仍可回复")).toBeVisible();
	expect(actions).toEqual([]);
	const open = timedCard(deadline, "open");
	chat.update(open);
	chat.create(message("interaction-followup-07", "我先按河畔路线拟了一版。"));
	await expect(page.locator('[data-message-id="interaction-followup-07"]')).toContainText("我先按河畔路线拟了一版。");
	await expect(custom).toHaveValue("两条路线都留");
	await page.screenshot({ path: info.outputPath("question-late-available.png"), animations: "disabled" });
	await custom.press("Enter");
	await expect(card.getByText("补答")).toBeVisible();
	await expect(card.getByText("两条路线都留")).toBeVisible();
	await expect(page.locator(`[data-message-id="${timed.id}-reply-10"]`)).toHaveCount(0);
	expect(actions).toHaveLength(1);
	expect(actions[0]).toMatchObject({
		action: "answer",
		answers: [{ questionId: "timed-route", text: "两条路线都留" }],
	});
});

test("one tap settles the original waiting card without a duplicate bubble or quotation", async ({ page }) => {
	const timed = timedCard(new Date(Date.now() + 45_000).toISOString());
	const input = message("interaction-input-05", "先给我选条周末路线。", true);
	const { sent } = await isolateChat(page, { items: [input, timed] });
	const actions: QuestionCardAction[] = [];
	await page.route(`**/v1/messages/${timed.id}/question`, (route) => {
		const action = route.request().postDataJSON() as QuestionCardAction;
		actions.push(action);
		return route.fulfill({ json: settleQuestion(timed, action) });
	});
	const card = page.locator(`[data-message-id="${timed.id}"] [data-interaction-card]`);
	await page.goto("/messages/main");
	await expect(card.getByRole("timer")).toBeVisible();
	await expect(card.getByRole("radio")).toHaveCount(3);
	await expect(card.getByRole("radio", { checked: true })).toHaveCount(0);
	await expect(card.getByRole("button", { name: /^(跳过|回复|提交|上一题|下一题)$/ })).toHaveCount(0);
	const first = card.getByRole("radio", { name: "河畔路线" });
	const market = card.getByRole("radio", { name: "市集路线" });
	await first.press("ArrowDown");
	await expect(market).toBeFocused();
	await expect(market).not.toBeChecked();
	expect(actions).toHaveLength(0);
	await card.getByText("市集路线", { exact: true }).click();
	await expect(card.getByRole("timer")).toHaveCount(0);
	await expect(market).toBeChecked();
	await expect(market).toBeDisabled();
	await expect(first).not.toBeChecked();
	await expect(first).toBeDisabled();
	await expect(card.getByText("河畔路线", { exact: true })).toBeVisible();
	await expect(card.getByText("说说你的想法", { exact: true })).toBeVisible();
	await expect(card.getByText("补答")).toHaveCount(0);
	await expect(page.locator(`[data-message-id="${timed.id}-reply-10"]`)).toHaveCount(0);
	await expect(page.getByText("市集路线", { exact: true })).toHaveCount(1);
	await expect(page.locator('[data-message-sender="self"]')).toHaveCount(1);
	expect(sent).toEqual([]);
	expect(actions).toHaveLength(1);
	expect(actions[0]).toMatchObject({
		action: "answer",
		version: 1,
		answers: [{ questionId: "timed-route", optionIds: ["market"] }],
	});
});
