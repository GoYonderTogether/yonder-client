import { devices, expect, type Page, test } from "@playwright/test";
import {
	type Member,
	MODEL_SCENES,
	type ModelPolicySnapshot,
	type SaveSceneRequest,
	type SceneModel,
	type UpdateBotRequest,
} from "@yonder/protocol";
import { bot, isolateChat, person } from "./chat-fixture.ts";

const deepseek = "mdl_deepseek";
const team = "mdl_team";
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
		modelChoice: team,
		modelOrder: [team, deepseek],
		modelEffort: "high",
	};
	type AccountOrder = { modelOrder?: string[] | null; subtaskModelOrder?: string[] | null };
	const globalWrites: AccountOrder[] = [];
	let policy: ModelPolicySnapshot = {
		revision: 0,
		fallback: "official",
		allowExtra: false,
		allowCloud: false,
		backgroundOrder: null,
	};
	const policyWrites: ModelPolicySnapshot[] = [];
	await page.route("**/v1/models/policy", (route) => {
		if (!roles) return route.fulfill({ status: 404, json: { error: "not_found" } });
		if (route.request().method() === "PUT") {
			const body = route.request().postDataJSON() as ModelPolicySnapshot;
			expect(body.revision).toBe(policy.revision);
			policyWrites.push(body);
			policy = { ...body, revision: body.revision + 1 };
		}
		return route.fulfill({ json: policy });
	});
	const sceneWrites: SaveSceneRequest[] = [];
	const botWrites: UpdateBotRequest[] = [];
	const models = [
		{ id: deepseek, name: "DeepSeek Flash", multiplier: 1, enabled: true, isDefault: true, efforts: ["low", "high"] },
		{ id: "mdl_glm", name: "GLM Flash", multiplier: 1, enabled: true, isDefault: false, efforts: ["high"] },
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
				models: ["team", "backup"],
				modelChoices: { team, backup },
				metadata: { team: { name: "团队推理", efforts: ["high"] }, backup: { name: "Backup model" } },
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
		policyWrites,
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
	await expect(
		page.locator('[data-page-layer="/me/models/default"]').getByText("Yonder 智能调度", { exact: true }),
	).toHaveCount(1);
	await expect(page.getByRole("dialog")).not.toContainText(/DeepSeek Flash|GLM Flash|1×/);
	const addQwen = page.getByRole("button", { name: "添加 Qwen", exact: true });
	await addQwen.click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [deepseek, qwen] });
	await expect(grip(page, "Qwen")).toBeFocused();
	await expect(addQwen).toHaveCount(0);
	await page.getByRole("button", { name: "添加 团队推理", exact: true }).click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [deepseek, qwen, team] });
	const teamGrip = grip(page, "团队推理");
	await expect(teamGrip).toBeFocused();
	await teamGrip.press("Home");
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [team, deepseek, qwen] });
	await expect(teamGrip).toBeFocused();
	await expect(teamGrip).toHaveCSS("outline-style", "solid");
	await page.reload();
	await expect(page.getByRole("listitem").filter({ has: teamGrip })).toContainText("默认");
	const qwenGrip = grip(page, "Qwen");
	const from = await qwenGrip.boundingBox();
	const to = await teamGrip.boundingBox();
	if (!from || !to) throw new Error("Expected both desktop handles to be visible");
	const x = from.x + from.width / 2;
	await page.mouse.move(x, from.y + from.height / 2);
	await page.mouse.down();
	await page.mouse.move(x, to.y + to.height / 2 - 5, { steps: 4 });
	await expect(page.getByRole("listitem").filter({ has: teamGrip }).locator('[data-insert="before"]')).toBeVisible();
	await expect(qwenGrip).toHaveCSS("outline-style", "none");
	await page.mouse.up();
	await expect(page.locator("[data-insert]")).toHaveCount(0);
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [qwen, team, deepseek] });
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
	await memory.getByRole("button", { name: "添加 Yonder 智能调度", exact: true }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ modelOrder: [backup, deepseek] });
	await memory.getByRole("radiogroup", { name: "费用" }).getByRole("radio", { name: "扣我的额度" }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ payer: "quota" });
	await expect(memory.getByRole("radio", { name: "扣我的额度" })).toBeChecked();
	await page.screenshot({ path: testInfo.outputPath("scene-model-order.png") });
	await memory.getByRole("button", { name: "移除 Yonder 智能调度", exact: true }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ modelOrder: [backup] });
	await memory.getByRole("button", { name: "移除 Backup model", exact: true }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ modelOrder: null, choice: null });
	await expect(memory.getByRole("button", { name: "添加 Backup model", exact: true })).toBeFocused();
	expect(globalWrites.at(-1)).toEqual({ modelOrder: [qwen, team, deepseek] });

	await page.goto(`/me/bots/${helper.id}/model/default`);
	await expect(grip(page, "团队推理")).toBeVisible();
	await page.getByRole("button", { name: "添加 Qwen", exact: true }).click();
	await expect.poll(() => botWrites.at(-1)).toEqual({ modelOrder: [team, deepseek, qwen] });
	await expect(grip(page, "Qwen")).toBeFocused();
	await grip(page, "Yonder 智能调度").press("ArrowUp");
	await expect.poll(() => botWrites.at(-1)).toEqual({ modelOrder: [deepseek, team, qwen], modelEffort: null });
	await expect(grip(page, "Yonder 智能调度")).toBeFocused();
	await page.getByRole("button", { name: /^思考强度/ }).click();
	await page.getByRole("option", { name: "高", exact: true }).click();
	await expect.poll(() => botWrites.at(-1)).toEqual({ modelEffort: "high" });
	await page.screenshot({ path: testInfo.outputPath("bot-model-order.png") });

	await page.goto(`/me/bots/${helper.id}/model/allowed`);
	await page.getByRole("checkbox", { name: "Yonder 智能调度", exact: true }).click();
	await expect
		.poll(() => botWrites.at(-1))
		.toEqual({
			allowedModelChoices: [qwen, team, backup],
			modelOrder: [team, qwen],
			modelEffort: null,
		});
});

test("main and subtask preferences are independent, and a Bot can return to account defaults", async ({
	page,
}, testInfo) => {
	const { globalWrites, botWrites } = await setup(page, [qwen, team], true);
	const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).last();
	await page.goto("/me/models");
	await expect(button(/^主模型/)).toContainText("Qwen");
	await expect(button(/^任务模型/)).toContainText("Yonder 智能调度");
	await expect(button(/^记忆整理/)).toHaveCount(0);
	await button(/^高级/).click();
	await expect(button(/^记忆整理/)).toBeVisible();
	await button(/^任务模型/).click();
	await button("添加 Qwen").click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ subtaskModelOrder: [qwen] });
	await button("添加 团队推理").click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ subtaskModelOrder: [qwen, team] });
	await grip(page, "团队推理").press("Home");
	await expect.poll(() => globalWrites.at(-1)).toEqual({ subtaskModelOrder: [team, qwen] });
	await expect(page.getByRole("listitem").filter({ has: grip(page, "团队推理") })).toContainText("默认");
	await expect(page.getByText("已保存", { exact: true })).toBeVisible();
	await page.goto(`/me/bots/${helper.id}/model`);
	await button(/^子任务/).click();
	await expect(page.getByText("团队推理", { exact: true }).first()).toBeVisible();
	await button("添加 Qwen").click();
	await expect.poll(() => botWrites.at(-1)).toEqual({ subtaskModelOrder: [qwen] });
	await button("跟随全局").click();
	await expect.poll(() => botWrites.at(-1)).toEqual({ subtaskModelOrder: null });
	await expect(button("添加 Qwen")).toBeVisible();
	await page.goto("/me/models/default");
	await expect(button("添加 Yonder 智能调度")).toHaveCount(0);
	await expect(grip(page, "Yonder 智能调度")).toBeVisible();
	await grip(page, "Yonder 智能调度").press("Home");
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: [deepseek, qwen, team] });
	await button("恢复平台默认").click();
	await expect.poll(() => globalWrites.at(-1)).toEqual({ modelOrder: null });
	await expect(button("恢复平台默认")).toHaveCount(0);
	await expect(page.getByText("已保存", { exact: true })).toBeVisible();
	await page.goto("/me/models");
	await expect(button(/^任务模型/)).toContainText("团队推理");
	await page.screenshot({ path: testInfo.outputPath("saved-subtask-order.png") });
});

test("background routing and fallback permissions persist independently of the primary model", async ({ page }) => {
	const { globalWrites, policyWrites } = await setup(page, [qwen], true);
	await page.goto("/me/models");
	await page.getByRole("button", { name: /^后台模型/ }).click();
	await page.getByRole("button", { name: "添加 Backup model", exact: true }).click();
	await expect
		.poll(() => policyWrites.at(-1))
		.toMatchObject({ revision: 0, backgroundOrder: [backup], allowExtra: false });
	await expect(page.getByRole("button", { name: "移除 Backup model", exact: true })).toBeVisible();
	await page.goto("/me/models");
	await expect(page.getByRole("button", { name: /^后台模型/ })).toContainText("Backup model");
	await page.getByRole("button", { name: /^自动回退/ }).click();
	const extra = page.getByRole("switch", { name: /允许使用额外余额/ });
	await expect(extra).not.toBeChecked();
	await extra.click();
	await expect
		.poll(() => policyWrites.at(-1))
		.toMatchObject({ revision: 1, allowExtra: true, allowCloud: false, backgroundOrder: [backup] });
	await page.getByRole("radio", { name: "暂停任务", exact: true }).click();
	await expect
		.poll(() => policyWrites.at(-1))
		.toMatchObject({ revision: 2, fallback: "pause", backgroundOrder: [backup] });
	await page.reload();
	await expect(page.getByRole("radio", { name: "暂停任务", exact: true })).toBeChecked();
	await expect(extra).toHaveCount(0);
	expect(globalWrites).toEqual([]);
});
test("Escape cancels a pointer reorder without saving", async ({ page }) => {
	const { globalWrites } = await setup(page, [deepseek, team, qwen]);
	await page.goto("/me/models/default");
	await grip(page, "Yonder 智能调度").hover();
	await page.mouse.down();
	await grip(page, "Qwen").hover({ position: { x: 10, y: 28 } });
	await expect(page.locator("[data-insert]")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.locator("[data-insert]")).toHaveCount(0);
	await page.mouse.up();
	expect(globalWrites).toEqual([]);
	await expect(page.getByRole("listitem").filter({ has: grip(page, "Yonder 智能调度") })).toContainText("默认");
});

test.describe("phone", () => {
	const { viewport, userAgent, deviceScaleFactor } = devices["iPhone 13"];
	test.use({ viewport, userAgent, deviceScaleFactor, isMobile: true, hasTouch: true });

	test("dragging a handle reorders a model without selecting or removing it", async ({ page }, testInfo) => {
		const { globalWrites } = await setup(page, [deepseek, team, qwen]);
		await page.goto("/me/models/default");
		await expect(grip(page, "Yonder 智能调度")).toHaveCSS("touch-action", "none");
		const first = await grip(page, "Yonder 智能调度").boundingBox();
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
		await expect(grip(page, "Yonder 智能调度")).toHaveCSS("outline-style", "none");
		await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await expect(page.locator("[data-insert]")).toHaveCount(0);
		await expect.poll(() => globalWrites).toEqual([{ modelOrder: [team, qwen, deepseek] }]);
		await expect(page.getByRole("listitem").filter({ has: grip(page, "团队推理") })).toContainText("默认");
		await expect(grip(page, "Yonder 智能调度")).toHaveCSS("outline-style", "none");
		await page.screenshot({ path: testInfo.outputPath("phone-model-order.png") });
	});
});

test("device transfer needs a single explicit grant and never enables extra credit", async ({ page }) => {
	const { policyWrites } = await setup(page, [qwen], true);
	await page.goto("/me/models");
	await page.getByRole("button", { name: /^自动回退/ }).click();
	const grant = page.getByRole("button", { name: "允许设备转云" });
	await expect(grant).toBeVisible();
	await expect(page.getByRole("switch", { name: /允许设备模型转云端/ })).toHaveCount(0);
	await grant.click();
	await expect(page.getByText(/对话和文件内容.*不使用额外余额/)).toBeVisible();
	await page.getByRole("button", { name: "取消", exact: true }).click();
	expect(policyWrites).toEqual([]);
	await page.getByRole("radio", { name: "仅用自己的模型" }).click();
	const own = page.getByRole("switch", { name: /允许设备模型转云端/ });
	await expect(own).not.toBeChecked();
	await page.getByRole("radio", { name: "使用 Yonder" }).click();
	await page.getByRole("button", { name: "确认开启" }).click();
	const revoke = page.getByRole("button", { name: "撤销设备转云" });
	await expect(revoke).toBeVisible();
	await revoke.click();
	await expect(grant).toBeVisible();
	expect(policyWrites.map(({ fallback, allowCloud, allowExtra }) => [fallback, allowCloud, allowExtra])).toEqual([
		["own", false, false],
		["official", true, false],
		["official", false, false],
	]);
});
