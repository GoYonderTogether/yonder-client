import { expect, test } from "@playwright/test";
import { MODEL_SCENES, type SceneModel } from "@yonder/protocol";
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

const providerList = {
	platformModels: [{ id: "mdl_plat", name: "DeepSeek-V4.1-Flash-1017", enabled: true, isDefault: true }],
	items: [
		{
			id: "prv_mine",
			scope: "user",
			name: "我的网关",
			baseUrl: "http://127.0.0.1:8080/v1",
			protocol: "openai",
			models: ["local-older", "local-model"],
			keyConfigured: true,
			enabled: true,
			isDefault: false,
			origin: "device",
			deviceId: "dev_1",
			deviceName: "工作室 Mac",
		},
	],
};

test.use({ viewport: { width: 1280, height: 900 } });

test("the account sets its fallback and one scene's model, and a Bot can pick a provider or follow", async ({
	page,
}, testInfo) => {
	await isolateChat(page, { items: [] });
	let current: { modelChoice: string | null } = { modelChoice: null };
	const patches: unknown[] = [];
	const defaults: Array<{ action: string; id: string; body: unknown }> = [];
	// The server stores the selected provider and the exact model it should answer with.
	let defaultId = "mdl_plat";
	let providerModel = "local-older";
	await page.route("**/v1/providers", (route) =>
		route.fulfill({
			json: {
				platformModels: providerList.platformModels.map((model) => ({ ...model, isDefault: model.id === defaultId })),
				items: providerList.items.map((item) => ({
					...item,
					defaultModel: providerModel,
					isDefault: item.id === defaultId,
				})),
			},
		}),
	);
	await page.route(/\/v1\/providers\/[^/]+\/default(?:-model)?$/, (route) => {
		expect(route.request().method()).toBe("POST");
		const [, , , id, action] = new URL(route.request().url()).pathname.split("/");
		const body = route.request().postDataJSON() as { model?: string };
		defaults.push({ id: id ?? "", action: action ?? "", body });
		if (action === "default-model" && body.model) providerModel = body.model;
		if (action === "default" && id) defaultId = id;
		return route.fulfill({ json: { ok: true } });
	});
	await page.route("**/v1/contacts", (route) =>
		route.fulfill({ json: { items: [defaultBot, { ...helper, ...current }] } }),
	);
	await page.route(`**/v1/bots/${helper.id}`, (route) => {
		const body = route.request().postDataJSON() as { modelChoice: string | null };
		patches.push(body);
		current = { modelChoice: body.modelChoice };
		return route.fulfill({ json: { ...helper, ...current, version: 2 } });
	});
	// Five scenes, each following the fallback until the test changes one.
	const selections = MODEL_SCENES.map((scene) => ({
		scene,
		choice: null as string | null,
		payer: "platform" as "platform" | "quota",
	}));
	const sceneList = (): SceneModel[] =>
		selections.map((entry) => {
			const providerId = entry.choice ?? defaultId;
			const own = providerId === "prv_mine";
			return {
				...entry,
				effective: {
					providerId,
					model: own ? providerModel : "DeepSeek-V4.1-Flash-1017",
					payer: own ? "platform" : entry.payer,
				},
			};
		});
	const sceneWrites: Array<{ scene: string; body: unknown }> = [];
	await page.route("**/v1/models/scenes", (route) => route.fulfill({ json: { scenes: sceneList() } }));
	await page.route("**/v1/models/providers/*/references", (route) =>
		route.fulfill({ json: { references: { scenes: [], bots: [], taskSessions: [] } } }),
	);
	await page.route("**/v1/models/scenes/**", (route) => {
		expect(route.request().method()).toBe("PUT");
		const scene = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
		const body = route.request().postDataJSON() as { choice: string | null; payer?: "platform" | "quota" };
		sceneWrites.push({ scene, body });
		const entry = selections.find((item) => item.scene === scene);
		if (!entry) throw new Error(`Unexpected scene ${scene}`);
		entry.choice = body.choice;
		if (body.payer) entry.payer = body.payer;
		return route.fulfill({ json: sceneList().find((item) => item.scene === scene) });
	});

	await page.goto("/me/models");
	const fallback = page.getByRole("heading", { name: "兜底模型", exact: true }).locator("..");
	const platform = fallback.getByRole("radio", { name: "DeepSeek-V4.1-Flash-1017", exact: true });
	const own = fallback.getByRole("radio", { name: "我的网关", exact: true });
	await expect(platform).toBeChecked();
	await expect(page.getByText("所有场景都用官方推荐模型，不需要设置。")).toBeVisible();
	await expect(page.getByText("记忆整理", { exact: true }).locator("..")).toContainText("官方承担");
	await page.screenshot({ path: testInfo.outputPath("fallback-model.png") });
	await own.click();
	await expect.poll(() => defaults).toEqual([{ action: "default", id: "prv_mine", body: {} }]);
	await expect(own).toBeChecked();
	await expect(platform).not.toBeChecked();
	await expect(page.getByText("兜底模型是 我的网关。")).toBeVisible();

	// One scene's own page: follow, official, own provider, and the payer for memory.
	await page.getByText("记忆整理", { exact: true }).click();
	await expect(page.getByRole("radio", { name: "跟随兜底模型" })).toBeChecked();
	await page.getByRole("radio", { name: "我的网关" }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ scene: "memory", body: { choice: "prv_mine" } });
	// An own provider pays with the key, so the payer control is not shown.
	await expect(page.getByRole("radiogroup", { name: "费用" })).toHaveCount(0);
	await expect(page.getByText("我的密钥", { exact: true })).toBeVisible();
	await page.getByRole("radio", { name: "DeepSeek-V4.1-Flash-1017" }).click();
	await expect.poll(() => sceneWrites.at(-1)).toEqual({ scene: "memory", body: { choice: "mdl_plat" } });
	await page.getByRole("radiogroup", { name: "费用" }).getByRole("radio", { name: "扣我的额度" }).click();
	await expect
		.poll(() => sceneWrites.at(-1))
		.toEqual({ scene: "memory", body: { choice: "mdl_plat", payer: "quota" } });
	await page.screenshot({ path: testInfo.outputPath("scene-memory.png") });

	// One Bot's own model: follow the main model, pick one, clear it again.
	await page.goto(`/me/bots/${helper.id}/model`);
	await expect(page.getByRole("radio", { name: "跟随主模型" })).toBeChecked();
	await expect(page.getByText("经 工作室 Mac 转发")).toBeVisible();
	await page.getByRole("radio", { name: "我的网关" }).click();
	await expect(page.getByRole("radio", { name: "我的网关" })).toBeChecked();
	await page.screenshot({ path: testInfo.outputPath("bot-model.png") });
	await expect.poll(() => patches).toEqual([{ modelChoice: "prv_mine" }]);
	await page.getByRole("radio", { name: "跟随主模型" }).click();
	await expect(page.getByRole("radio", { name: "跟随主模型" })).toBeChecked();
	await expect.poll(() => patches).toEqual([{ modelChoice: "prv_mine" }, { modelChoice: null }]);
});
