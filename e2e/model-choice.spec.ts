import { expect, test } from "@playwright/test";
import { MODEL_SCENES, type SceneModel, type UpdateBotRequest } from "@yonder/protocol";
import { bot, isolateChat, person } from "./chat-fixture.ts";

const defaultBot = { ...bot, ownerId: person.id, isDefault: true };
const helper = {
	...bot,
	id: "model-bot",
	handle: "modelbot",
	displayName: "模型助手",
	ownerId: person.id,
	isDefault: false,
};
const official = { id: "mdl_plat", name: "DeepSeek Flash", enabled: true, multiplier: 1, efforts: ["low", "high"] };
const cloud = {
	id: "prv_mine",
	scope: "user",
	name: "团队供应商",
	baseUrl: "https://example.test",
	protocol: "openai",
	models: ["claude", "other"],
	modelChoices: { claude: "mdl_claude", other: "mdl_other" },
	defaultModel: "other",
	metadata: { claude: { name: "Claude Sonnet", efforts: ["low", "medium", "high"] } },
	keyConfigured: true,
	enabled: true,
	isDefault: false,
	origin: "cloud",
};
const relay = {
	...cloud,
	id: "prv_relay",
	name: "工作室模型",
	models: ["qwen"],
	modelChoices: { qwen: "mdl_relay" },
	defaultModel: "qwen",
	metadata: { qwen: { name: "Qwen" } },
	origin: "device",
	deviceId: "dev_1",
	deviceName: "工作室 Mac",
};

test.use({ viewport: { width: 1280, height: 900 } });

test("selects exact models for the global default, scenes, and a Bot's allowed list", async ({ page }, testInfo) => {
	await isolateChat(page, { items: [] });
	// Single-choice servers predate the optional background policy.
	await page.route("**/v1/models/policy", (route) => route.fulfill({ status: 404, json: { error: "not_found" } }));
	let current: UpdateBotRequest = { modelChoice: null };
	let defaultChoice = official.id;
	let relayOnline = true;
	const patches: UpdateBotRequest[] = [];
	const defaults: string[] = [];
	await page.route("**/v1/providers", (route) =>
		route.fulfill({
			json: {
				defaultChoice,
				platformModels: [{ ...official, isDefault: defaultChoice === official.id }],
				items: [cloud, { ...relay, deviceStatus: relayOnline ? "online" : "offline" }],
			},
		}),
	);
	await page.route(/\/v1\/providers\/[^/]+\/default$/, (route) => {
		expect(route.request().method()).toBe("POST");
		defaultChoice = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
		defaults.push(defaultChoice);
		return route.fulfill({ json: { ok: true } });
	});
	await page.route("**/v1/contacts", (route) =>
		route.fulfill({ json: { items: [defaultBot, { ...helper, ...current }] } }),
	);
	await page.route(`**/v1/bots/${helper.id}`, (route) => {
		const body = route.request().postDataJSON() as UpdateBotRequest;
		patches.push(body);
		current = { ...current, ...body };
		return route.fulfill({ json: { ...helper, ...current, version: patches.length + 1 } });
	});
	const selections = MODEL_SCENES.map((scene) => ({
		scene,
		choice: null as string | null,
		payer: "platform" as "platform" | "quota",
	}));
	const sceneList = (): SceneModel[] =>
		selections.map((entry) => {
			const id = entry.choice ?? defaultChoice;
			const providerId = id === "mdl_relay" ? "prv_relay" : id === "mdl_claude" ? "prv_mine" : "mdl_plat";
			return {
				...entry,
				effective: {
					providerId,
					model: id === "mdl_relay" ? "qwen" : id === "mdl_claude" ? "claude" : "deepseek",
					payer: providerId !== "mdl_plat" ? "platform" : entry.payer,
				},
			};
		});
	const sceneWrites: unknown[] = [];
	await page.route("**/v1/models/scenes", (route) => route.fulfill({ json: { scenes: sceneList() } }));
	await page.route("**/v1/models/scenes/**", (route) => {
		expect(route.request().method()).toBe("PUT");
		const scene = new URL(route.request().url()).pathname.split("/").at(-1);
		const body = route.request().postDataJSON() as Partial<(typeof selections)[number]>;
		sceneWrites.push({ scene, body });
		const entry = selections.find((item) => item.scene === scene);
		if (!entry) throw new Error(`Unexpected scene ${scene}`);
		Object.assign(entry, body);
		return route.fulfill({ json: sceneList().find((item) => item.scene === scene) });
	});
	const layer = (path: string) => page.locator(`[data-page-layer="${path}"]`);
	const back = (path: string) => layer(path).getByRole("button", { name: "返回", exact: true }).click();
	await page.goto("/me/models");
	await page.getByRole("button", { name: /^全局默认模型/ }).click();
	await expect(page.getByRole("radio", { name: "Yonder 智能调度", exact: true })).toBeChecked();
	await expect(page.getByText(/DeepSeek Flash|1×/)).toHaveCount(0);
	const globalRelay = page.getByRole("radio", { name: "Qwen", exact: true });
	await expect(globalRelay).toBeDisabled();
	await expect(globalRelay).toHaveAccessibleDescription("工作室模型 · 工作室 Mac · 在线 · 当前设置不可用 自带");
	await page.getByRole("radio", { name: "Claude Sonnet", exact: true }).click();
	await expect.poll(() => defaults).toEqual(["mdl_claude"]);
	await expect(page.getByRole("radio", { name: "Claude Sonnet" })).toBeChecked();
	await page.screenshot({ path: testInfo.outputPath("global-model.png") });
	await back("/me/models/default");

	await page.getByRole("button", { name: /^高级/ }).click();
	await page.getByRole("button", { name: /^记忆整理/ }).click();
	const memory = layer("/me/models/scene-memory");
	await expect(memory.getByRole("radio", { name: "跟随全局默认" })).toBeChecked();
	await expect(memory.getByText("我的密钥", { exact: true })).toBeVisible();
	await memory.getByRole("radio", { name: "Yonder 智能调度" }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ scene: "memory", body: { choice: "mdl_plat" } });
	await page.getByRole("radiogroup", { name: "费用" }).getByRole("radio", { name: "扣我的额度" }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ scene: "memory", body: { payer: "quota" } });
	await page.screenshot({ path: testInfo.outputPath("scene-memory.png") });
	await back("/me/models/scene-memory");

	await page.getByRole("button", { name: /^任务执行/ }).click();
	await layer("/me/models/scene-task").getByRole("radio", { name: "Qwen" }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ scene: "task", body: { choice: "mdl_relay" } });
	const offlineRelay = layer("/me/models/scene-task").getByRole("radio", { name: "Qwen", exact: true });
	await expect(offlineRelay).toBeChecked();
	relayOnline = false;
	await expect(offlineRelay).toBeDisabled({ timeout: 20_000 });
	await expect(offlineRelay).toBeChecked();
	await expect(offlineRelay).toHaveAccessibleDescription("工作室模型 · 工作室 Mac · 离线 自带");
	await page.screenshot({ path: testInfo.outputPath("scene-offline-device.png") });
	await back("/me/models/scene-task");

	await expect(layer("/me/models").getByRole("button", { name: "Bot 模型" })).toHaveCount(0);
	await page.getByRole("button", { name: "我的 Bot", exact: true }).click();
	await page.getByRole("button", { name: /^模型助手/ }).click();
	await layer(`/me/bots/${helper.id}`).getByRole("button", { name: "模型", exact: true }).click();
	await page.getByRole("button", { name: /^默认模型/ }).click();
	await expect(page.getByRole("radio", { name: "跟随场景设置" })).toBeChecked();
	await page.getByRole("radio", { name: "Claude Sonnet" }).click();
	await expect.poll(() => patches.at(-1)).toEqual({ modelChoice: "mdl_claude", modelEffort: null });
	await page.getByRole("button", { name: /^思考强度/ }).click();
	await page.getByRole("option", { name: "高", exact: true }).click();
	await expect.poll(() => patches.at(-1)).toEqual({ modelEffort: "high" });
	await page.screenshot({ path: testInfo.outputPath("bot-model.png") });
	await back(`/me/bots/${helper.id}/model/default`);

	await page.getByRole("button", { name: /^可调用模型/ }).click();
	await page.getByRole("checkbox", { name: "Claude Sonnet" }).click();
	await expect
		.poll(() => patches.at(-1))
		.toEqual({
			allowedModelChoices: ["mdl_plat", "mdl_other", "mdl_relay"],
			modelChoice: null,
			modelEffort: null,
		});
	await expect(page.getByRole("checkbox", { name: "Claude Sonnet" })).not.toBeChecked();
	await page.screenshot({ path: testInfo.outputPath("bot-allowed.png") });
	await page.goto(`/me/models/bots/${helper.id}/default`);
	await expect(page.getByRole("radio", { name: "跟随场景设置" })).toBeChecked();
	await expect(page.getByRole("radio", { name: "Claude Sonnet" })).toHaveCount(0);
});
