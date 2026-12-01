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

async function setup(page: Page, initial: string[] | null = null) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, { items: [] });
	let global = initial;
	let relayOnline = true;
	let member: Member = { ...helper, modelChoice: glm, modelOrder: [glm, deepseek], modelEffort: "high" };
	const globalWrites: Array<{ modelOrder: string[] }> = [];
	const sceneWrites: SaveSceneRequest[] = [];
	const botWrites: UpdateBotRequest[] = [];
	const models = [
		{ id: deepseek, name: "DeepSeek Flash", multiplier: 1, enabled: true, isDefault: true, efforts: ["low", "high"] },
		{ id: glm, name: "GLM Flash", multiplier: 1, enabled: true, isDefault: false, efforts: ["high"] },
	];
	const providers = () => ({
		defaultChoice: global?.[0] ?? deepseek,
		modelOrder: global,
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
		const body = route.request().postDataJSON() as { modelOrder: string[] };
		globalWrites.push(body);
		global = body.modelOrder;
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
	await page.mouse.up();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [qwen, glm, deepseek] });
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
		await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await expect.poll(() => globalWrites).toEqual([{ modelOrder: [glm, qwen, deepseek] }]);
		await expect(page.getByRole("listitem").filter({ has: grip(page, "GLM Flash") })).toContainText("默认");
		await page.screenshot({ path: testInfo.outputPath("phone-model-order.png") });
	});
});
