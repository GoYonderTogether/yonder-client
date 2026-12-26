import { devices, expect, type Page, test } from "@playwright/test";
import {
	type Member,
	MODEL_SCENES,
	type SaveSceneRequest,
	type SceneModel,
	type UpdateBotRequest,
} from "@yonder/protocol";
import { bot, isolateChat, person } from "./chat-fixture.ts";

const deepseek = "mdl_deepseek";
const glm = "mdl_glm";
const qwen = "mdl_qwen";
const backup = "mdl_backup";
const helper = { ...bot, id: "model-order-bot", ownerId: person.id, isDefault: false, displayName: "排序 Bot" };

async function setup(page: Page, initial: string[] | null = null, roles = false) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, { items: [] });
	let global = initial;
	let children: string[] | null = null;
	let relayOnline = true;
	let member: Member = {
		...helper,
		...(roles ? { subtaskModelOrder: null } : {}),
		modelChoice: glm,
		modelOrder: [glm, deepseek],
		modelEffort: "high",
	};
	type AccountOrder = { modelOrder?: string[] | null; subtaskModelOrder?: string[] | null };
	const globalWrites: AccountOrder[] = [];
	const sceneWrites: SaveSceneRequest[] = [];
	const botWrites: UpdateBotRequest[] = [];
	const models = [
		{ id: deepseek, name: "DeepSeek Flash", multiplier: 1, enabled: true, isDefault: true, efforts: ["low", "high"] },
		{ id: glm, name: "GLM Flash", multiplier: 1, enabled: true, isDefault: false, efforts: ["high"] },
	];
	const providers = () => ({
		defaultChoice: global?.[0] ?? deepseek,
		modelOrder: global,
		...(roles ? { baselineChoice: deepseek, subtaskModelOrder: children } : {}),
		items: [
			{
				id: "prv_device",
				scope: "user",
				name: "工作室模型",
				origin: "device",
				deviceName: "工作室 Mac",
				deviceStatus: relayOnline ? "online" : "offline",
				models: ["qwen"],
				modelChoices: { qwen },
				metadata: { qwen: { name: "Qwen" } },
				keyConfigured: true,
				enabled: true,
			},
			{
				id: "prv_cloud",
				scope: "user",
				name: "团队供应商",
				origin: "cloud",
				models: ["backup"],
				modelChoices: { backup },
				metadata: { backup: { name: "Backup model" } },
				keyConfigured: true,
				enabled: true,
			},
		],
		platformModels: models,
	});
	const scenes: SceneModel[] = MODEL_SCENES.map((scene) => ({
		scene,
		choice: null,
		modelOrder: null,
		payer: "platform",
		effective: { providerId: "prv_platform", model: "Current", payer: "platform" },
	}));
	await page.route("**/v1/providers", (route) => route.fulfill({ json: providers() }));
	await page.route("**/v1/models/default-order", (route) => {
		expect(route.request().method()).toBe("PUT");
		const body = route.request().postDataJSON() as AccountOrder;
		globalWrites.push(body);
		if (body.modelOrder !== undefined) global = body.modelOrder;
		if (body.subtaskModelOrder !== undefined) children = body.subtaskModelOrder;
		return route.fulfill({ json: providers() });
	});
	await page.route("**/v1/models/scenes", (route) => route.fulfill({ json: { scenes } }));
	await page.route("**/v1/models/scenes/*", (route) => {
		const target = scenes.find((scene) => route.request().url().endsWith(`/${scene.scene}`));
		if (!target) return route.abort();
		const body = route.request().postDataJSON() as SaveSceneRequest;
		sceneWrites.push(body);
		Object.assign(target, body);
		if (body.modelOrder) target.choice = body.modelOrder[0] ?? null;
		return route.fulfill({ json: target });
	});
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [bot, member] } }));
	await page.route(`**/v1/bots/${helper.id}`, (route) => {
		const body = route.request().postDataJSON() as UpdateBotRequest;
		botWrites.push(body);
		member = { ...member, ...body, version: member.version + 1 };
		if (body.modelOrder) member.modelChoice = body.modelOrder[0] ?? null;
		return route.fulfill({ json: member });
	});
	return {
		globalWrites,
		sceneWrites,
		botWrites,
		setRelayOnline: (online: boolean) => {
			relayOnline = online;
		},
	};
}

const grip = (page: Page, model: string) => page.getByRole("button", { name: `调整 ${model} 的顺序`, exact: true });

test("global, scene and Bot orders save independently with keyboard and scope behavior", async ({ page }, testInfo) => {
	const { globalWrites, sceneWrites, botWrites, setRelayOnline } = await setup(page);
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto("/me/models");
	await expect(page.getByRole("button", { name: "Bot 模型", exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: /^全局默认模型/ }).click();
	await expect(page.getByText("默认", { exact: true })).toBeVisible();
	const addQwen = page.getByRole("button", { name: "添加 Qwen", exact: true });
	await addQwen.click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [deepseek, qwen] });
	await expect(grip(page, "Qwen")).toBeFocused();
	await expect(addQwen).toHaveCount(0);
	await page.getByRole("button", { name: "添加 GLM Flash", exact: true }).click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [deepseek, qwen, glm] });
	const glmGrip = grip(page, "GLM Flash");
	await expect(glmGrip).toBeFocused();
	await glmGrip.press("Home");
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [glm, deepseek, qwen] });
	await expect(glmGrip).toBeFocused();
	await expect(glmGrip).toHaveCSS("outline-style", "solid");
	await page.reload();
	await expect(page.getByRole("listitem").filter({ has: glmGrip })).toContainText("默认");
	const qwenGrip = grip(page, "Qwen");
	const from = await qwenGrip.boundingBox();
	const to = await glmGrip.boundingBox();
	if (!from || !to) throw new Error("Expected both desktop handles to be visible");
	const x = from.x + from.width / 2;
	await page.mouse.move(x, from.y + from.height / 2);
	await page.mouse.down();
	await page.mouse.move(x, to.y + to.height / 2 - 5, { steps: 4 });
	await expect(page.getByRole("listitem").filter({ has: glmGrip }).locator('[data-insert="before"]')).toBeVisible();
	await expect(qwenGrip).toHaveCSS("outline-style", "none");
	await page.mouse.up();
	await expect(page.locator("[data-insert]")).toHaveCount(0);
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [qwen, glm, deepseek] });
	await expect(page.getByRole("listitem").filter({ has: qwenGrip })).toContainText("默认");
	await expect(qwenGrip).toHaveCSS("outline-style", "none");
	setRelayOnline(false);
	await page.reload();
	const relay = page.getByRole("listitem").filter({ has: qwenGrip });
	await expect(relay).toContainText("默认");
	await expect(relay).toContainText("工作室 Mac · 离线");
	await page.screenshot({ path: testInfo.outputPath("global-model-order.png") });
	setRelayOnline(true);

	await page.goto("/me/models/scene-memory");
	const memory = page.locator('[data-page-layer="/me/models/scene-memory"]');
	await expect(memory.getByText("跟随全局默认", { exact: true })).toBeVisible();
	await expect(memory.getByRole("button", { name: "添加 Qwen", exact: true })).toBeDisabled();
	await memory.getByRole("button", { name: "添加 Backup model", exact: true }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ modelOrder: [backup] });
	await expect(memory.getByRole("radiogroup", { name: "费用" })).toHaveCount(0);
	await memory.getByRole("button", { name: "添加 DeepSeek Flash", exact: true }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ modelOrder: [backup, deepseek] });
	await memory.getByRole("radiogroup", { name: "费用" }).getByRole("radio", { name: "扣我的额度" }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ payer: "quota" });
	await expect(memory.getByRole("radio", { name: "扣我的额度" })).toBeChecked();
	await page.screenshot({ path: testInfo.outputPath("scene-model-order.png") });
	await memory.getByRole("button", { name: "移除 DeepSeek Flash", exact: true }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ modelOrder: [backup] });
	await memory.getByRole("button", { name: "移除 Backup model", exact: true }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ modelOrder: null, choice: null });
	await expect(memory.getByRole("button", { name: "添加 Backup model", exact: true })).toBeFocused();
	expect(globalWrites.at(-1)).toEqual({ modelOrder: [qwen, glm, deepseek] });

	await page.goto(`/me/bots/${helper.id}/model/default`);
	await expect(grip(page, "GLM Flash")).toBeVisible();
	await page.getByRole("button", { name: "添加 Qwen", exact: true }).click();
	await expect.poll(() => botWrites.at(-1)).toEqual({ modelOrder: [glm, deepseek, qwen] });
	await expect(grip(page, "Qwen")).toBeFocused();
	await grip(page, "DeepSeek Flash").press("ArrowUp");
	await expect.poll(() => botWrites.at(-1)).toEqual({ modelOrder: [deepseek, glm, qwen], modelEffort: null });
	await expect(grip(page, "DeepSeek Flash")).toBeFocused();
	await page.getByRole("button", { name: /^思考强度/ }).click();
	await page.getByRole("option", { name: "高", exact: true }).click();
	await expect.poll(() => botWrites.at(-1)).toEqual({ modelEffort: "high" });
	await page.screenshot({ path: testInfo.outputPath("bot-model-order.png") });

	await page.goto(`/me/bots/${helper.id}/model/allowed`);
	await page.getByRole("checkbox", { name: "DeepSeek Flash", exact: true }).click();
	await expect
		.poll(() => botWrites.at(-1))
		.toEqual({
			allowedModelChoices: [glm, qwen, backup],
			modelOrder: [glm, qwen],
			modelEffort: null,
		});
});

test("main and subtask preferences are independent, and a Bot can return to account defaults", async ({
	page,
}, testInfo) => {
	const { globalWrites, botWrites } = await setup(page, [qwen, glm], true);
	const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).last();
	await page.goto("/me/models");
	await expect(button(/^主模型/)).toContainText("Qwen");
	await expect(button(/^子任务/)).toContainText("DeepSeek Flash");
	await expect(button(/^记忆整理/)).toHaveCount(0);
	await button(/^高级/).click();
	await expect(button(/^记忆整理/)).toBeVisible();
	await button(/^子任务/).click();
	await button("添加 Qwen").click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ subtaskModelOrder: [qwen] });
	await button("添加 GLM Flash").click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ subtaskModelOrder: [qwen, glm] });
	await grip(page, "GLM Flash").press("Home");
	await expect.poll(() => globalWrites.at(-1)).toEqual({ subtaskModelOrder: [glm, qwen] });
	await expect(page.getByRole("listitem").filter({ has: grip(page, "GLM Flash") })).toContainText("默认");
	await expect(page.getByText("已保存", { exact: true })).toBeVisible();
	await page.goto(`/me/bots/${helper.id}/model`);
	await button(/^子任务/).click();
	await expect(page.getByText("GLM Flash", { exact: true }).first()).toBeVisible();
	await button("添加 Qwen").click();
	await expect.poll(() => botWrites.at(-1)).toEqual({ subtaskModelOrder: [qwen] });
	await button("跟随全局").click();
	await expect.poll(() => botWrites.at(-1)).toEqual({ subtaskModelOrder: null });
	await expect(button("添加 Qwen")).toBeVisible();
	await page.goto("/me/models/default");
	await expect(button("添加 DeepSeek Flash")).toHaveCount(0);
	await expect(grip(page, "DeepSeek Flash")).toBeVisible();
	await grip(page, "DeepSeek Flash").press("Home");
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [deepseek, qwen, glm] });
	await button("恢复平台默认").click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: null });
	await expect(button("恢复平台默认")).toHaveCount(0);
	await expect(page.getByText("已保存", { exact: true })).toBeVisible();
	await page.goto("/me/models");
	await expect(button(/^子任务/)).toContainText("GLM Flash");
	await page.screenshot({ path: testInfo.outputPath("saved-subtask-order.png") });
});

test("Escape cancels a pointer reorder without saving", async ({ page }) => {
	const { globalWrites } = await setup(page, [deepseek, glm, qwen]);
	await page.goto("/me/models/default");
	await grip(page, "DeepSeek Flash").hover();
	await page.mouse.down();
	await grip(page, "Qwen").hover({ position: { x: 10, y: 28 } });
	await expect(page.locator("[data-insert]")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.locator("[data-insert]")).toHaveCount(0);
	await page.mouse.up();
	expect(globalWrites).toEqual([]);
	await expect(page.getByRole("listitem").filter({ has: grip(page, "DeepSeek Flash") })).toContainText("默认");
});

test.describe("phone", () => {
	const { viewport, userAgent, deviceScaleFactor } = devices["iPhone 13"];
	test.use({ viewport, userAgent, deviceScaleFactor, isMobile: true, hasTouch: true });

	test("dragging a handle reorders a model without selecting or removing it", async ({ page }, testInfo) => {
		const { globalWrites } = await setup(page, [deepseek, glm, qwen]);
		await page.goto("/me/models/default");
		await expect(grip(page, "DeepSeek Flash")).toHaveCSS("touch-action", "none");
		const first = await grip(page, "DeepSeek Flash").boundingBox();
		const last = await grip(page, "Qwen").boundingBox();
		if (!first || !last) throw new Error("Expected both handles to be visible");
		const input = await page.context().newCDPSession(page);
		const point = { x: first.x + first.width / 2, y: first.y + first.height / 2 };
		await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
		await input.send("Input.dispatchTouchEvent", {
			type: "touchMove",
			touchPoints: [{ x: point.x, y: last.y + last.height / 2 + 5 }],
		});
		expect(globalWrites).toHaveLength(0);
		await expect(
			page
				.getByRole("listitem")
				.filter({ has: grip(page, "Qwen") })
				.locator('[data-insert="after"]'),
		).toBeVisible();
		await expect(grip(page, "DeepSeek Flash")).toHaveCSS("outline-style", "none");
		await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await expect(page.locator("[data-insert]")).toHaveCount(0);
		await expect.poll(() => globalWrites).toEqual([{ modelOrder: [glm, qwen, deepseek] }]);
		await expect(page.getByRole("listitem").filter({ has: grip(page, "GLM Flash") })).toContainText("默认");
		await expect(grip(page, "DeepSeek Flash")).toHaveCSS("outline-style", "none");
		await page.screenshot({ path: testInfo.outputPath("phone-model-order.png") });
	});
});
