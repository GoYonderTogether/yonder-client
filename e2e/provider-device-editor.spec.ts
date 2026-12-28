import { mkdir } from "node:fs/promises";
import { devices, expect, type Page, test } from "@playwright/test";
import type { DeviceSummary, DiscoverModelsRequest, Provider, SaveProviderRequest } from "@yonder/protocol";
import { isolateChat } from "./chat-fixture.ts";

const dir = process.env.YONDER_PREVIEW_DIR;
async function capture(page: Page, filename: string) {
	if (!dir) return;
	await mkdir(dir, { recursive: true });
	await page.screenshot({ path: `${dir}/${filename}.png`, animations: "disabled", scale: "css" });
}
const device: DeviceSummary = {
	id: "dev_00000000000000000000000001",
	name: "工作 Mac",
	platform: "macos",
	appVersion: "0.3.0",
	status: "online",
	lastSeenAt: "2026-11-22T10:00:00.000Z",
	current: false,
};
const lastOnlineAt = "2026-11-19T02:15:00.000Z";
const offline: DeviceSummary = {
	...device,
	id: "dev_00000000000000000000000002",
	name: "另一台 Windows",
	platform: "windows",
	status: "offline",
	lastOnlineAt,
};
const phone: DeviceSummary = { ...device, id: "dev_00000000000000000000000003", name: "不支持的手机", platform: "ios" };
const endpoint = {
	endpointId: "00000000-0000-4000-8000-000000000001",
	revision: 1,
	label: "本地模型 A",
	protocol: "openai-chat",
} as const;
const approvedAnthropic = {
	...endpoint,
	protocol: "anthropic-messages" as const,
	endpointId: "00000000-0000-4000-8000-000000000002",
	label: "本地 Anthropic",
};
const savedCloud: Provider = {
	id: "prv_00000000000000000000000001",
	scope: "user",
	origin: "cloud",
	name: "既有云端供应商",
	baseUrl: "https://models.example.test",
	enabled: true,
	isDefault: false,
	keyConfigured: true,
	protocol: "openai-chat",
	models: ["legacy"],
};
const expectedTarget = { origin: "device", deviceId: device.id, endpointId: endpoint.endpointId } as const;
async function setup(page: Page, { configured = false }: { configured?: boolean } = {}) {
	await isolateChat(page);
	await page.emulateMedia({ reducedMotion: "reduce" });
	const received: { discovery: DiscoverModelsRequest[]; saves: SaveProviderRequest[] } = { discovery: [], saves: [] };
	let items: Provider[] = configured ? [savedCloud] : [];
	await page.route("**/v1/devices", (route) =>
		route.fulfill({
			json: {
				items: [
					{ ...device, modelEndpoints: [endpoint, approvedAnthropic] },
					{
						...offline,
						modelEndpoints: [{ ...endpoint, endpointId: "00000000-0000-4000-8000-000000000003", label: "备用地址" }],
					},
					{
						...offline,
						id: "dev_00000000000000000000000004",
						name: "家用电脑",
						lastOnlineAt: null,
						modelEndpoints: [{ ...endpoint, endpointId: "00000000-0000-4000-8000-000000000005" }],
					},
					{
						...phone,
						modelEndpoints: [{ ...endpoint, endpointId: "00000000-0000-4000-8000-000000000004", label: "不应显示" }],
					},
				],
			},
		}),
	);
	await page.route("**/v1/providers/models", (route) => {
		received.discovery.push(route.request().postDataJSON());
		return route.fulfill({
			json: { models: ["fixture-model"], metadata: { "fixture-model": { contextLength: 4096 } } },
		});
	});
	await page.route("**/v1/providers", (route) => {
		if (route.request().method() === "GET") return route.fulfill({ json: { items, platformModels: [] } });
		const payload = route.request().postDataJSON() as SaveProviderRequest;
		received.saves.push(payload);
		const next: Provider = {
			...payload,
			id: "prv_00000000000000000000000002",
			scope: "user",
			baseUrl: payload.baseUrl ?? "",
			origin: payload.origin ?? "cloud",
			...(payload.origin === "device" ? { deviceName: device.name, deviceStatus: "online" } : {}),
			enabled: true,
			isDefault: true,
			keyConfigured: payload.origin !== "device",
		};
		items = [next, ...items];
		return route.fulfill({ json: next });
	});
	return received;
}
const name = (page: Page) => page.getByRole("textbox", { name: "名称", exact: true });
const url = (page: Page) => page.getByRole("textbox", { name: "请求地址", exact: true });
const location = (page: Page) => page.getByRole("button", { name: /^运行位置:/ });
async function chooseFixture(page: Page) {
	const option = page.getByRole("checkbox", { name: "fixture-model" });
	await option.check();
	await page.getByRole("button", { name: "应用", exact: true }).click();
}
const discoveredModel = (page: Page) => page.getByRole("textbox", { name: "请求模型", exact: true }).first();
const discover = (page: Page) => page.getByRole("button", { name: "获取模型列表", exact: true });
async function start(page: Page) {
	await page.goto("/me/models/add");
	await expect(name(page)).toBeVisible();
}
async function openAdvanced(page: Page) {
	const button = page.getByRole("button", { name: /^高级设置/ });
	if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
}

test("a preset waits for permission to replace a draft and a key stays on its own origin", async ({ page }) => {
	await setup(page);
	await start(page);
	const custom = page.getByRole("radio", { name: "自定义", exact: true });
	const deepSeek = page.getByRole("radio", { name: "DeepSeek", exact: true });
	const key = page.getByLabel("API Key");
	const dialog = page.getByRole("dialog", { name: "放弃更改", exact: true });
	await url(page).fill("https://models.example.test");
	await key.fill("fixture");
	await url(page).selectText();
	await url(page).press("ArrowRight");
	await url(page).pressSequentially("/v1");
	await expect(key).toHaveValue("fixture");
	await deepSeek.click();
	await dialog.getByRole("button", { name: "取消" }).click();
	await expect(custom).toBeChecked();
	await expect(custom).toBeFocused();
	await expect(url(page)).toHaveValue("https://models.example.test/v1");
	await expect(key).toHaveValue("fixture");
	await url(page).clear();
	await url(page).fill("https://other.example.test");
	await expect(key).toHaveValue("");
	await custom.press("ArrowRight");
	await dialog.getByRole("button", { name: "放弃更改" }).click();
	await expect(deepSeek).toBeChecked();
	await expect(deepSeek).toBeFocused();
	await expect(name(page)).toHaveValue("DeepSeek");
});

test("desktop hover follows the visible controls and stays on the row over More", async ({ page }) => {
	await setup(page, { configured: true });
	await page.goto("/me/models/suppliers");
	const row = page.getByRole("listitem").filter({ hasText: savedCloud.name });
	const more = row.getByRole("button", { name: "更多操作" });
	const background = () => row.evaluate((element) => getComputedStyle(element).backgroundColor);
	await expect(more).toBeVisible();
	const rest = await background();
	await row.getByRole("button", { name: "编辑供应商" }).hover();
	await expect.poll(background).not.toBe(rest);
	await more.hover();
	await expect.poll(background).not.toBe(rest);
	const box = await more.boundingBox();
	if (!box) throw new Error("Missing More button");
	await page.mouse.move(box.x - 2, box.y + box.height / 2);
	expect(await more.evaluate((element) => element.matches(":hover"))).toBe(false);
	await page.getByRole("button", { name: "添加供应商" }).click();
	await expect(name(page)).toBeVisible();
	const preset = page.getByRole("radio", { name: "DeepSeek", exact: true });
	const capsule = preset.locator("..");
	const segment = await capsule.boundingBox();
	if (!segment) throw new Error("Missing preset");
	await page.mouse.move(segment.x + segment.width / 2, segment.y - 3);
	expect(await capsule.evaluate((element) => element.matches(":hover"))).toBe(false);
	const advanced = page.getByRole("button", { name: /^高级设置/ });
	const text = await advanced.evaluate((element) => getComputedStyle(element).color);
	const surface = await advanced.evaluate((element) => getComputedStyle(element).backgroundColor);
	await advanced.hover();
	await expect(advanced).not.toHaveCSS("background-color", surface);
	await expect(advanced).toHaveCSS("color", text);
});

test.describe("touch targets", () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
	test("the edge of a compact control operates it without toggling its neighbour", async ({ page }) => {
		await setup(page);
		await start(page);
		const toggle = page.getByRole("switch");
		const arrow = page.getByRole("button", { name: "高级", exact: true });
		async function tapTopEdge(control: typeof toggle) {
			const rect = await control.boundingBox();
			if (!rect) throw new Error("Missing touch target");
			await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2 - 21);
		}
		await expect(toggle).toBeChecked();
		await tapTopEdge(toggle);
		await expect(toggle).not.toBeChecked();
		await expect(arrow).toHaveAttribute("aria-expanded", "false");
		await tapTopEdge(arrow);
		await expect(arrow).toHaveAttribute("aria-expanded", "true");
		await expect(toggle).not.toBeChecked();
		await arrow.tap();
		await url(page).fill("https://models.example.test");
		await page.getByLabel("API Key").fill("fixture");
		await discover(page).tap();
		const all = page.getByRole("button", { name: "全选", exact: true });
		await expect(all).toBeVisible();
		await tapTopEdge(all);
		await expect(page.getByRole("checkbox", { name: "fixture-model" })).toBeChecked();
		const filter = page.getByRole("checkbox", { name: "只看已选" });
		await tapTopEdge(filter);
		await expect(filter).toBeChecked();
	});
});

test("one editor selects Cloud or an approved Desktop, and Web sends only the exact opaque target", async ({
	page,
}) => {
	const requests = await setup(page);
	await start(page);
	await openAdvanced(page);
	await expect(location(page)).toHaveText("云端");
	await expect(name(page).locator("xpath=../..").locator("label > span")).toHaveText("*");
	// The note is a labelled multi-line field now, so it is found by its label rather than by the
	// input's DOM depth, and it carries no required mark of its own.
	const note = page.getByRole("textbox", { name: "备注", exact: true });
	await expect(note).toHaveValue("");
	// The note is optional: it is a plain textarea, so it never carries the required attribute.
	await expect(note).not.toHaveAttribute("required", "");
	await capture(page, "provider-web-cloud");
	await url(page).fill("http://localhost:11434/v1");
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect(page.getByRole("alert")).toHaveText("本机地址需要选择运行设备。");
	expect(requests).toEqual({ discovery: [], saves: [] });
	await location(page).click();
	await expect(page.getByRole("option", { name: /工作 Mac.*在线/ })).toBeVisible();
	const at = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" }).format(
		new Date(lastOnlineAt),
	);
	await expect(page.getByRole("option", { name: `另一台 Windows · 上次在线 ${at}` })).toBeVisible();
	await expect(page.getByRole("option", { name: "家用电脑 · 离线" })).toBeVisible();
	await expect(page.getByRole("option", { name: /不支持的手机/ })).toHaveCount(0);
	await capture(page, "provider-web-device-options");
	await page.getByRole("option", { name: /工作 Mac.*在线/ }).click();
	await expect(url(page)).toHaveCount(0);
	await expect(page.getByLabel("API Key")).toHaveCount(0);
	await page.getByRole("button", { name: /^请求地址:/ }).click();
	await page.getByRole("option", { name: "本地模型 A" }).click();
	await name(page).fill("本机模型 Vol.1");
	await discover(page).click();
	await chooseFixture(page);
	await expect(discoveredModel(page)).toHaveValue("fixture-model");
	expect(requests.discovery).toEqual([{ protocol: "openai-chat", ...expectedTarget }]);
	await capture(page, "provider-web-device-bound");
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect
		.poll(() => requests.saves)
		.toEqual([
			{
				transports: ["device"],
				disabledModels: [],
				name: "本机模型 Vol.1",
				note: null,
				models: ["fixture-model"],
				metadata: { "fixture-model": { name: "fixture-model", contextLength: 4096 } },
				protocol: "openai-chat",
				...expectedTarget,
			},
		]);
	const bound = page.getByRole("listitem").filter({
		has: page.getByText("本机模型 Vol.1", { exact: true }),
	});
	await expect(bound.getByRole("img", { name: /工作 Mac/ })).toBeVisible();
	await expect(bound.getByText("密钥未配置", { exact: true })).toHaveCount(0);
	await capture(page, "provider-web-list-device");
	await bound.getByRole("button", { name: "编辑供应商", exact: true }).click();
	await expect(location(page)).toBeDisabled();
	await expect(location(page)).toHaveText("工作 Mac · 在线");
	await page.setViewportSize({ width: 1280, height: 900 });
	await start(page);
	await openAdvanced(page);
	await location(page).click();
	await page.getByRole("option", { name: /工作 Mac.*在线/ }).click();
	await page.getByRole("button", { name: /^请求地址:/ }).click();
	await page.getByRole("option", { name: approvedAnthropic.label }).click();
	const protocol = page.getByRole("button", { name: /^协议:/ });
	await expect(protocol).toBeDisabled();
	await expect(protocol).toHaveText("Anthropic Messages");
	await expect(page.getByLabel("API Key")).toHaveCount(0);
	await capture(page, "provider-web-anthropic-bound");
	await discover(page).click();
	await chooseFixture(page);
	await expect(discoveredModel(page)).toHaveValue("fixture-model");
	expect(requests.discovery.at(-1)).toEqual({
		protocol: "anthropic-messages",
		...expectedTarget,
		endpointId: approvedAnthropic.endpointId,
	});
});
test("existing cloud key is not revealed and uses the stored key by provider ID", async ({ page }) => {
	const requests = await setup(page, { configured: true });
	await page.goto("/me/models/suppliers");
	await page.getByRole("button", { name: "编辑供应商", exact: true }).click();
	await expect(name(page)).toHaveValue("既有云端供应商");
	await expect(page.getByLabel("API Key")).toHaveCount(0);
	await discover(page).click();
	await chooseFixture(page);
	await expect(discoveredModel(page)).toHaveValue("legacy");
	expect(requests.discovery).toEqual([
		{ protocol: "openai-chat", baseUrl: savedCloud.baseUrl, providerId: savedCloud.id },
	]);
	expect(requests.saves).toEqual([]);
});

async function localSession(page: Page) {
	const session = {
		id: "local-browser-session",
		deviceId: device.id,
		deviceName: device.name,
		platform: device.platform,
		appVersion: device.appVersion,
		lastSeenAt: device.lastSeenAt,
		createdAt: device.lastSeenAt,
		current: true,
	};
	await page.route("**/v1/me/sessions", (route) => route.fulfill({ json: { items: [session] } }));
}

test("desktop shell uses the same editor and keeps localhost in the current-device IPC", async ({ page }) => {
	const requests = await setup(page);
	const patches: SaveProviderRequest[] = [];
	await page.route("**/v1/providers/prv_00000000000000000000000002", async (route) => {
		expect(route.request().method()).toBe("PATCH");
		const payload = route.request().postDataJSON() as SaveProviderRequest;
		patches.push(payload);
		await route.fulfill({ json: { ...payload, scope: "user", id: "prv_00000000000000000000000002" } });
	});
	await page.setViewportSize({ width: 1280, height: 1080 });
	const registrations: unknown[] = [];
	await page.exposeFunction("recordProviderRegistration", (record: unknown) => registrations.push(record));
	let rejectedRegistrations = 0;
	await page.exposeFunction("recordProviderRejection", () => ++rejectedRegistrations);
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
		localStorage.setItem("dev.yonder.desktop.refresh-token", "browser-fixture");
		Object.assign(window, {
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => 1,
				unregisterCallback() {},
				invoke: async (command: string, args: unknown) => {
					if (command === "get_desktop_refresh_token") return "browser-fixture";
					if (command === "device_model_register" || command === "device_model_set_key") {
						if ((args as { baseUrl?: string }).baseUrl === "http://127.0.0.1:9999/v1") {
							await (window as Window & { recordProviderRejection: () => Promise<void> }).recordProviderRejection();
							throw new Error("Synthetic local endpoint registration failed");
						}
						await (
							window as Window & {
								recordProviderRegistration: (record: unknown) => Promise<void>;
							}
						).recordProviderRegistration({ command, args });
						return {
							endpointId:
								command === "device_model_register"
									? "00000000-0000-4000-8000-000000000005"
									: (args as { endpointId: string }).endpointId,
							revision: 1,
							label: "本地模型",
							protocol: "anthropic-messages",
						};
					}
					return null;
				},
			},
		});
	});
	await localSession(page);
	let checks = 0;
	await page.route("**/v1/devices", (route) => {
		checks++;
		const modelEndpoints = registrations.length
			? [
					endpoint,
					approvedAnthropic,
					{ ...approvedAnthropic, endpointId: "00000000-0000-4000-8000-000000000005", label: "新地址" },
				]
			: [endpoint, approvedAnthropic];
		return route.fulfill({ json: { items: [{ ...device, current: true, modelEndpoints }] } });
	});
	await page.goto("/me/models/add");
	await expect(location(page)).toHaveText("工作 Mac · 在线");
	await expect(page.getByRole("button", { name: /^请求地址:/ })).toHaveCount(0);
	await expect(url(page)).toHaveCount(1);
	await expect(url(page)).toBeEditable();
	await expect(url(page)).toHaveAttribute("required", "");
	await expect(url(page)).toHaveValue("");
	await expect(discoveredModel(page)).toHaveValue("");
	expect(registrations).toEqual([]);
	await capture(page, "provider-desktop-local-address-empty");
	await name(page).fill("桌面本地模型");
	await url(page).fill("http://127.0.0.1:9999/v1");
	await discover(page).click();
	await expect.poll(() => rejectedRegistrations).toBe(1);
	await expect(page.getByRole("alert")).toHaveText("设备或地址不可用。");
	await discoveredModel(page).fill("fixture-model");
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect.poll(() => rejectedRegistrations).toBe(2);
	await expect(page.getByRole("alert")).toHaveText("设备或地址不可用。");
	expect(requests).toEqual({ discovery: [], saves: [] });
	await discoveredModel(page).fill("");
	await url(page).fill("http://127.0.0.1:8788/v1");
	const protocol = page.getByRole("button", { name: /^协议:/ });
	await protocol.click();
	await page.getByRole("option", { name: "Anthropic Messages" }).click();
	await expect(protocol).toHaveText("Anthropic Messages");
	const keyField = page.getByLabel("API Key");
	await expect(keyField).toHaveAttribute("type", "password");
	await expect(page.locator('label[for="provider-key"]')).toHaveText("API Key");
	await keyField.scrollIntoViewIfNeeded();
	await capture(page, "provider-desktop-anthropic-loopback");
	await keyField.fill("synthetic-local-key");
	await discover(page).click();
	await chooseFixture(page);
	await expect(discoveredModel(page)).toHaveValue("fixture-model");
	expect(checks).toBeGreaterThan(1);
	const target = { origin: "device", deviceId: device.id, endpointId: "00000000-0000-4000-8000-000000000005" } as const;
	expect(requests.discovery).toEqual([{ protocol: "anthropic-messages", ...target }]);
	const registerLocal = {
		command: "device_model_register",
		args: expect.objectContaining({
			context: { ownerId: "chat-person", deviceId: device.id, sessionId: "local-browser-session" },
			baseUrl: "http://127.0.0.1:8788/v1",
			protocol: "anthropic-messages",
			apiKey: "synthetic-local-key",
		}),
	};
	expect(registrations).toEqual([registerLocal]);
	await expect(keyField).toHaveValue("synthetic-local-key");
	await page
		.getByRole("group", { name: "fixture-model", exact: true })
		.getByRole("button", { name: "高级", exact: true })
		.click();
	const effort = page.getByRole("button", { name: "思考档位", exact: true }).first();
	await effort.click();
	const menu = page.getByRole("menu", { name: "思考档位" });
	await expect(menu.getByRole("menuitemcheckbox")).toHaveText(["off", "low", "medium", "high", "max"]);
	await menu.getByRole("menuitemcheckbox", { name: "low", exact: true }).click();
	await menu.getByRole("menuitemcheckbox", { name: "high", exact: true }).click();
	await expect(menu.getByRole("menuitemcheckbox", { name: "low", exact: true })).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await expect(menu.getByRole("menuitemcheckbox", { name: "high", exact: true })).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await capture(page, "provider-raw-effort-menu-zh");
	await page.keyboard.press("Shift+Tab");
	await expect(menu).toBeHidden();
	await expect(effort).toBeFocused();
	await effort.press("ArrowDown");
	await expect(menu).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(effort).toContainText("low");
	await expect(effort).toContainText("high");
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect
		.poll(() => requests.saves.at(-1))
		.toMatchObject({
			...target,
			protocol: "anthropic-messages",
			metadata: { "fixture-model": { name: "fixture-model", contextLength: 4096, efforts: ["low", "high"] } },
		});
	expect(requests.saves.at(-1)).not.toHaveProperty("baseUrl");
	expect(requests.saves.at(-1)).not.toHaveProperty("apiKey");
	expect(registrations).toEqual([registerLocal, registerLocal]);
	await expect(page.getByRole("button", { name: "编辑供应商", exact: true })).toBeVisible();
	await page.getByRole("button", { name: "编辑供应商", exact: true }).click();
	await expect(location(page)).toBeDisabled();
	const savedEndpoint = page.getByRole("button", { name: /^请求地址:/ });
	await expect(savedEndpoint).toBeDisabled();
	await expect(savedEndpoint).toHaveText("新地址");
	await expect(protocol).toBeDisabled();
	await expect(protocol).toHaveText("Anthropic Messages");
	await expect(url(page)).toHaveCount(0);
	await expect(keyField).toHaveValue("");
	await page
		.getByRole("group", { name: "fixture-model", exact: true })
		.getByRole("button", { name: "高级", exact: true })
		.click();
	await expect(effort).toContainText("low");
	await expect(effort).toContainText("high");
	await capture(page, "provider-canonical-desktop-bound-edit");
	await discover(page).click();
	await chooseFixture(page);
	await expect(discoveredModel(page)).toHaveValue("fixture-model");
	await expect.poll(() => requests.discovery).toHaveLength(2);
	await expect(effort).toContainText("low");
	await expect(effort).toContainText("high");
	expect(registrations).toHaveLength(2);
	await keyField.fill("synthetic-replacement-key");
	await discover(page).click();
	await chooseFixture(page);
	await expect(discoveredModel(page)).toHaveValue("fixture-model");
	await expect(keyField).toHaveValue("synthetic-replacement-key");
	await expect
		.poll(() => requests.discovery)
		.toEqual(Array.from({ length: 3 }, () => ({ protocol: "anthropic-messages", ...target })));
	expect(registrations).toHaveLength(3);
	expect(registrations.at(-1)).toEqual({
		command: "device_model_set_key",
		args: {
			context: { ownerId: "chat-person", deviceId: device.id, sessionId: "local-browser-session" },
			endpointId: target.endpointId,
			apiKey: "synthetic-replacement-key",
		},
	});
	expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("synthetic-");
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect
		.poll(() => patches)
		.toEqual([
			{
				...target,
				protocol: "anthropic-messages",
				transports: ["device"],
				disabledModels: [],
				name: "桌面本地模型",
				note: null,
				models: ["fixture-model"],
				metadata: { "fixture-model": { name: "fixture-model", contextLength: 4096, efforts: ["low", "high"] } },
			},
		]);
	expect(registrations).toHaveLength(4);
	expect(registrations.at(-1)).toEqual(registrations.at(-2));
});

test("existing relay providers retain device identity and can be tested, but never open a cloud key form", async ({
	page,
}) => {
	await setup(page);
	await page.route("**/v1/providers", (route) =>
		route.fulfill({
			json: {
				items: [
					{
						...savedCloud,
						id: "prv_00000000000000000000000003",
						name: "既有设备供应商",
						origin: "device",
						deviceId: device.id,
						deviceName: device.name,
						baseUrl: "http://127.0.0.1:9012/v1",
					},
				],
				platformModels: [],
			},
		}),
	);
	await page.route("**/v1/providers/prv_00000000000000000000000003/test", (route) => {
		expect(route.request().method()).toBe("POST");
		expect(route.request().postDataJSON()).toEqual({});
		return route.fulfill({ json: { ok: true } });
	});
	await page.goto("/me/models/suppliers");
	const custom = page.getByRole("listitem").filter({ hasText: "既有设备供应商" });
	await expect(custom.getByText("既有设备供应商", { exact: true })).toBeVisible();
	await expect(custom.getByRole("img", { name: /工作 Mac/ })).toBeVisible();
	await expect(custom.locator("svg.lucide-cloud")).toHaveCount(0);
	await expect(custom.getByRole("button", { name: "编辑供应商" })).toHaveCount(0);
	await expect(page.getByText("http://127.0.0.1:9012/v1", { exact: true })).toHaveCount(0);
	await custom.getByRole("button", { name: "更多操作", exact: true }).click();
	await expect(page.getByRole("menuitem", { name: "复制", exact: true })).toHaveCount(0);
	await expect(page.getByRole("menuitem", { name: "删除供应商", exact: true })).toBeEnabled();
	await page.getByRole("menuitem", { name: "检测连通", exact: true }).click();
	await expect(custom.getByText("连接成功", { exact: true })).toBeVisible();
	await capture(page, "provider-legacy-relay-list");
});

for (const width of [1280, 390]) {
	test(`provider navigation and dirty draft remain usable without a native dialog at ${width}px`, async ({ page }) => {
		const requests = await setup(page);
		await page.emulateMedia({ reducedMotion: "no-preference" });
		await page.setViewportSize({ width, height: 900 });
		await page.addInitScript(() => {
			window.confirm = () => {
				throw new Error("No native confirmation in this host");
			};
		});
		await page.goto("/tasks");
		const entry = page.getByRole("button", { name: "设置", exact: true });
		await entry.click();
		await page.getByRole("button", { name: "模型与服务", exact: true }).click();
		await page.getByRole("button", { name: "我的供应商与设备", exact: true }).click();
		const back = (path: string) =>
			page.locator(`[data-page-layer="${path}"]`).getByRole("button", { name: "返回", exact: true });
		const open = async () => {
			await page.getByRole("button", { name: "添加供应商", exact: true }).click();
		};
		const modal = page.getByRole("dialog", { name: "放弃更改", exact: true }).and(page.locator('[aria-modal="true"]'));
		await open();
		await name(page).click();
		await expect(name(page)).toBeFocused();
		await capture(page, `provider-clean-${width}`);
		await back("/me/models/suppliers/add").click();
		await expect(page).toHaveURL(/\/me\/models\/suppliers$/);
		await open();
		await name(page).fill("浏览器测试");
		await back("/me/models/suppliers/add").click();
		await expect(modal).toBeVisible({ timeout: 3000 });
		await expect(modal).toBeFocused();
		await expect
			.poll(() => modal.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41))
			.toBeCloseTo(0, 0);
		await capture(page, `provider-confirmation-${width}`);
		await page.keyboard.press("Escape");
		await expect(modal).toHaveCount(0);
		await expect(name(page)).toHaveValue("浏览器测试");
		await expect(back("/me/models/suppliers/add")).toBeFocused();
		// The scrim can disappear before the panel finishes animating. Its portal must not eat clicks.
		await expect(name(page)).toBeEnabled();
		await name(page).focus();
		const editable = await name(page).evaluate((element) => {
			const { x, y, width, height } = element.getBoundingClientRect();
			return document.elementFromPoint(x + width / 2, y + height / 2) === element;
		});
		expect(editable).toBe(true);
		const customPreset = page.getByRole("radio", { name: "自定义", exact: true });
		const deepSeekPreset = page.getByRole("radio", { name: "DeepSeek", exact: true });
		await expect(customPreset).toBeChecked();
		await expect(deepSeekPreset).not.toBeChecked();
		if (width === 1280) {
			const close = page.getByRole("button", { name: "关闭", exact: true });
			await close.click();
			await modal.getByRole("button", { name: "取消", exact: true }).click();
			await expect(modal).toHaveCount(0);
			await expect(close).toBeFocused();
			await expect(page).toHaveURL(/\/me\/models\/suppliers\/add$/);
		}
		await page.keyboard.press("Escape");
		await expect(modal).toBeFocused();
		await page.keyboard.press("Shift+Tab");
		const discard = modal.getByRole("button", { name: "放弃更改", exact: true });
		await expect(discard).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/\/me\/models\/suppliers$/);
		await expect(modal).toHaveCount(0);
		await open();
		await expect(name(page)).toHaveValue("");
		await name(page).fill("浏览器测试");
		await url(page).fill("https://models.example.test");
		await page.getByLabel("API Key").fill("synthetic-fixture-only");
		await discover(page).click();
		await chooseFixture(page);
		await expect(discoveredModel(page)).toHaveValue("fixture-model");
		await page.getByRole("button", { name: "保存", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/models\/suppliers$/);
		const saved = page.getByRole("listitem").filter({ has: page.getByText("浏览器测试", { exact: true }) });
		await expect(saved.getByRole("button", { name: "编辑供应商", exact: true })).toBeVisible();
		expect(requests.saves).toHaveLength(1);
		if (width === 390) {
			await back("/me/models/suppliers").click();
			await expect(page).toHaveURL(/\/me\/models$/);
			await back("/me/models").click();
			await expect(page).toHaveURL(/\/me$/);
		}
		await page.getByRole("button", { name: "关闭", exact: true }).click();
		await expect(page).toHaveURL(/\/tasks$/);
		await expect(page.locator("[data-overlay-backdrop]")).toHaveCount(0);
		await expect(entry).toBeFocused();
	});
}

const providerSizes = [
	[1140, 760],
	[390, 844],
] as const;
for (const [width, height] of providerSizes) {
	test.describe(`width ${width}`, () => {
		if (width === 390) test.use({ isMobile: true, hasTouch: true, userAgent: devices["iPhone 15"].userAgent });
		test(`provider activity and editor at ${width}`, async ({ page }) => {
			await setup(page, { configured: true });
			await page.setViewportSize({ width, height });
			const reads: string[] = [];
			page.on("request", (request) => {
				const path = new URL(request.url()).pathname;
				if (path.startsWith("/v1/providers/")) reads.push(path);
			});
			await page.route("**/v1/providers/*/insights", (route) =>
				route.fulfill({
					json: {
						providerId: savedCloud.id,
						days: 30,
						calls: 18,
						systemCalls: 1,
						unknownCostCalls: 0,
						costs: [{ source: "computed", currency: "USD", amount: "2.12" }],
						references: [{ kind: "bot", name: "工作助手", model: "legacy" }],
						expected: [{ scene: "task", model: "legacy", position: 1, transport: "cloud" }],
						recent: [
							{
								scene: "task",
								ok: true,
								at: "2026-12-13T01:00:00Z",
								model: "legacy",
								fallbackIndex: 1,
								transport: "cloud",
								reason: null,
								runId: null,
							},
						],
					},
				}),
			);
			await page.goto("/me/models/suppliers");
			await expect(page.getByText(savedCloud.name, { exact: true })).toBeVisible();
			expect(reads).toEqual([]);
			await capture(page, `list-${width}`);
			const more = page.getByRole("button", { name: "更多操作", exact: true });
			if (width === 1140) {
				await more.focus();
				await page.keyboard.press("ArrowDown");
				await expect(page.getByRole("menuitem", { name: "用量与调用" })).toBeFocused();
				await page.keyboard.press("Escape");
				await expect(more).toBeFocused();
			}
			await more.click();
			const activity = page.getByRole(width === 1140 ? "menuitem" : "button", { name: "用量与调用", exact: true });
			await expect(activity).toBeVisible();
			await capture(page, `menu-${width}`);
			await activity.click();
			await expect(page.getByText(/2.12 USD/)).toBeVisible();
			expect(reads).toEqual([`/v1/providers/${savedCloud.id}/insights`]);
			await expect(page.getByText(/工作助手/)).not.toBeVisible();
			await capture(page, `activity-${width}`);
			await page.getByText("配置引用", { exact: true }).click();
			await expect(page.getByText(/工作助手/)).toBeVisible();
			await page.getByText("场景路由", { exact: true }).click();
			await capture(page, `routes-${width}`);
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "编辑供应商", exact: true }).click();
			await expect(name(page)).toHaveValue(savedCloud.name);
			await capture(page, `edit-${width}`);
		});
	});

	test(`selected local subscription uses only desktop quota at ${width}`, async ({ page }) => {
		await setup(page);
		await page.setViewportSize({ width, height });
		await localSession(page);
		await page.route("**/v1/devices", (route) => route.fulfill({ json: { items: [{ ...device, current: true }] } }));
		const calls: string[] = [];
		await page.exposeFunction("quotaUsage", (id: string) => {
			calls.push(id);
			return (id === "selected" ? 30 : 60) + calls.filter((x) => x === id).length;
		});
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
			localStorage.setItem("dev.yonder.desktop.refresh-token", "browser-fixture");
			let selectedAccountId = "selected";
			Object.assign(window, {
				__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
				__TAURI_INTERNALS__: {
					metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
					transformCallback: () => 1,
					unregisterCallback() {},
					async invoke(command: string, args: { accountId?: string; settings?: { selectedAccountId: string } }) {
						if (command === "get_desktop_refresh_token") return "browser-fixture";
						if (command === "chatgpt_provider_save" && args.settings)
							selectedAccountId = args.settings.selectedAccountId;
						if (["chatgpt_provider_read", "chatgpt_provider_save", "chatgpt_provider_models"].includes(command))
							return {
								name: "OpenAI",
								saved: true,
								selectedAccountId,
								selectedModel: "local-model",
								accounts: ["another", "selected"].map((id) => ({
									id,
									email: `${id}@example.test`,
									status: "connected",
									models: [{ id: "local-model", label: "Local" }],
								})),
							};
						if (command === "chatgpt_provider_quota" && args.accountId) {
							const api = window as Window & { quotaUsage: (id: string) => Promise<number> };
							const usedPercent = await api.quotaUsage(args.accountId);
							return {
								unlimited: false,
								windows: [
									{ windowSeconds: 18000, usedPercent, resetsAt: 1797184800 },
									{ windowSeconds: 604800, usedPercent: usedPercent - 10, resetsAt: 1797284800 },
								],
							};
						}
						return null;
					},
				},
			});
		});
		await page.goto("/me/models/suppliers");
		const provider = page.getByText("OpenAI", { exact: true });
		const quota = page.getByRole("button", { name: "刷新订阅余量", exact: true });
		const assertFits = async () => {
			await expect(quota.first()).toBeInViewport({ ratio: 1 });
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
		};
		await expect(quota).toHaveAccessibleDescription(/5 小时剩余 69%.*7 天剩余 79%/s);
		expect(await provider.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		await assertFits();
		expect(calls).toEqual(["selected"]);
		await capture(page, `quota-after-list-${width}`);
		await quota.click();
		await expect(quota).toHaveAccessibleDescription(/5 小时剩余 68%/);
		expect(calls).toEqual(["selected", "selected"]);
		await page.getByRole("button", { name: "编辑供应商", exact: true }).click();
		const account = (id: string) => page.getByRole("listitem").filter({ hasText: `${id}@example.test`, has: quota });
		const first = account("another").getByRole("button", { name: "刷新订阅余量", exact: true });
		await expect(first).toHaveAccessibleDescription(/5 小时剩余 39%.*7 天剩余 49%/s);
		const current = account("selected");
		for (const value of ["68%", "78%"]) await expect(current.getByText(value, { exact: true })).toBeVisible();
		await expect(quota).toHaveCount(2);
		await assertFits();
		await capture(page, `quota-after-edit-${width}`);
		await first.click();
		await expect(first).toHaveAccessibleDescription(/5 小时剩余 38%/);
		await expect(current).toContainText("68%");
		await expect(current.locator('[aria-current="true"]')).toContainText("selected@example.test");
		expect(calls).toEqual(["selected", "selected", "another", "another"]);
		const other = account("another");
		const percent = other.getByText("38%", { exact: true });
		await percent.hover();
		await capture(page, `quota-hover-${width}`);
		await percent.click({ button: "right" });
		await expect(page.getByRole("menuitem", { name: "断开连接" })).toBeVisible();
		await page.keyboard.press("Escape");
		await percent.click();
		await expect(other.locator('[aria-current="true"]')).toContainText("another@example.test");
		expect(calls).toEqual(["selected", "selected", "another", "another"]);
	});
	test.describe(`width ${width}`, () => {
		if (width === 390) test.use({ isMobile: true, hasTouch: true, userAgent: devices["iPhone 15"].userAgent });
		test(`multiple providers at ${width}`, async ({ page }) => {
			await setup(page);
			await page.setViewportSize({ width, height });
			const providers: Provider[] = ["个人账号", "本机推理", "项目备用", "团队订阅", "研发网关"].map((name, index) => {
				const model = ["chat-flash", "qwen-32b", "coder-v2", "chat-pro", "reasoning-v3"][index] ?? "chat";
				return {
					...savedCloud,
					id: savedCloud.id + index,
					name,
					models: [model, `${model}-mini`],
					defaultModel: model,
					...(index === 1 || index === 4
						? {
								...expectedTarget,
								deviceName: device.name,
								deviceStatus: index === 1 ? "online" : "offline",
								transports: index === 1 ? ["device"] : ["cloud", "device"],
							}
						: {}),
				};
			});
			await page.route("**/v1/providers", (route) => route.fulfill({ json: { items: providers, platformModels: [] } }));
			await page.goto("/me/models/suppliers");
			await expect(page.getByText("研发网关")).toBeVisible();
			await capture(page, `multi-${width}`);
			await page.getByRole("button", { name: "更多操作", exact: true }).last().click();
			const remove = page.getByRole(width === 1140 ? "menuitem" : "button", { name: "删除供应商", exact: true });
			await expect(remove).toBeInViewport();
			await capture(page, `edge-menu-${width}`);
			await remove.click();
			await expect(page.getByRole("dialog", { name: /删除.*研发网关/ })).toBeVisible();
			await capture(page, `delete-${width}`);
		});
	});
}

test("300 discovered models stay candidates, only two explicitly selected models are saved", async ({ page }) => {
	const requests = await setup(page);
	await page.route("**/v1/providers/models", (route) =>
		route.fulfill({ json: { models: Array.from({ length: 300 }, (_, i) => `candidate-${i}`) } }),
	);
	await start(page);
	await name(page).fill("批量选择");
	await url(page).fill("https://models.example.test");
	await page.getByLabel("API Key").fill("synthetic-fixture-only");
	await discover(page).click();
	await expect(page.getByText("已选 0 / 共 300", { exact: true })).toBeVisible();
	await page.getByRole("checkbox", { name: "candidate-1", exact: true }).check();
	await page.getByRole("checkbox", { name: "candidate-299", exact: true }).check();
	await expect(page.getByText("已选 2 / 共 300", { exact: true })).toBeVisible();
	await capture(page, "two-of-300");
	await page.getByRole("button", { name: "应用", exact: true }).click();
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect.poll(() => requests.saves[0]?.models).toEqual(["candidate-1", "candidate-299"]);
	expect(Object.keys(requests.saves[0]?.metadata ?? {})).toEqual(["candidate-1", "candidate-299"]);
});

for (const [width, height] of providerSizes) {
	test.describe(`width ${width}`, () => {
		if (width === 390) test.use({ isMobile: true, hasTouch: true, userAgent: devices["iPhone 15"].userAgent });
		test(`edit several models at ${width}`, async ({ page }) => {
			await setup(page);
			await page.setViewportSize({ width, height });
			const models = ["chat-flash", "chat-pro", "reasoning-mini", "coder-v2", "coder-fast"];
			const provider = {
				...savedCloud,
				name: "个人账号",
				models,
				defaultModel: models[0],
				metadata: { "chat-pro": { contextLength: 128000, note: "项目文档" } },
			};
			await page.route("**/v1/providers", (route) =>
				route.fulfill({ json: { items: [provider], platformModels: [] } }),
			);
			await page.goto("/me/models/suppliers");
			await page.getByRole("button", { name: "编辑供应商" }).click();
			await expect(name(page)).toHaveValue("个人账号");
			await expect(page.getByRole("textbox", { name: "请求模型" })).toHaveCount(5);
			await capture(page, `many-edit-${width}`);
		});
	});
}

test("desktop Codex subscription waits for its own relay and replaces both account and explicit chat defaults", async ({
	page,
}) => {
	await setup(page);
	await localSession(page);
	await page.route("**/v1/devices", (route) => route.fulfill({ json: { items: [{ ...device, current: true }] } }));
	const model = "gpt-6.3-astra";
	const accountId = "selected";
	const nativeCalls: string[] = [];
	let effort: string | null = null;
	const proxy = "http://127.0.0.1:7890";
	let configured: string | null = null;
	const changes: (string | null)[] = [];
	let authorized = false;
	let discovered = false;
	let shared = false;
	let reads = 0;
	await page.exposeFunction(
		"codexFixture",
		(command: string, args: { accountId?: string; model?: string; effort?: string | null; proxy?: string | null }) => {
			if (command === "proxy_read") return configured;
			if (command === "proxy_test") {
				if (args.proxy !== proxy) throw new Error("proxy_unavailable");
				return;
			}
			if (command === "proxy_save") {
				configured = args.proxy ?? null;
				changes.push(configured);
				return;
			}
			if (command === "authorize") authorized = true;
			if (!authorized) return null;
			if (command === "set_effort" && args.accountId === accountId && args.model === model)
				effort = args.effort ?? null;
			if (command === "models") discovered = true;
			if (command === "quota") return { windows: [], unlimited: true };
			if (command === "test" || command === "share") {
				nativeCalls.push([command, args.accountId, args.model].join("/"));
				if (command === "test") return { text: "OK" };
				shared = true;
			}
			return {
				name: "OpenAI",
				saved: true,
				note: null,
				selectedAccountId: accountId,
				selectedModel: discovered ? model : null,
				accounts: [
					{
						id: accountId,
						email: "selected@example.test",
						status: "connected",
						modelEfforts: effort ? { [model]: effort } : {},
						models: discovered
							? [{ id: model, label: "GPT-6.3-Astra", efforts: ["low", "medium", "high", "xhigh"] }]
							: [],
						...(shared ? { botEndpointId: endpoint.endpointId, botModel: model } : {}),
					},
				],
			};
		},
	);
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
		localStorage.setItem("dev.yonder.desktop.refresh-token", "browser-fixture");
		Object.assign(window, {
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => 1,
				unregisterCallback() {},
				async invoke(command: string, args: unknown) {
					if (command === "get_desktop_refresh_token") return "browser-fixture";
					if (!command.startsWith("chatgpt_provider_")) return null;
					const fixture = window as Window & { codexFixture: (command: string, args: unknown) => Promise<unknown> };
					return fixture.codexFixture(command.slice("chatgpt_provider_".length), args);
				},
			},
		});
	});
	const provider = {
		...savedCloud,
		...expectedTarget,
		protocol: "openai-responses",
		models: [model],
		modelChoices: { [model]: "selected" },
		name: "ChatGPT 2",
	};
	const other = {
		...provider,
		id: "prv_00000000000000000000000002",
		name: "ChatGPT 1",
		endpointId: approvedAnthropic.endpointId,
		deviceStatus: "online",
		modelChoices: { [model]: "wrong" },
	};
	let order = ["old", "backup"];
	let chatOrder = ["old-chat"];
	const list = () => ({
		items: [other, ...(shared ? [{ ...provider, deviceStatus: reads >= 2 ? "online" : "offline" }] : [])],
		platformModels: [],
		modelOrder: order,
		defaultChoice: order[0],
	});
	const chat = () => ({
		scene: "chat",
		choice: chatOrder[0],
		modelOrder: chatOrder,
		payer: "platform",
		effective:
			chatOrder[0] === "selected"
				? { model, providerId: provider.id, payer: "platform" }
				: { model: "legacy", providerId: "legacy", payer: "platform" },
	});
	const writes: unknown[] = [];
	await page.route("**/v1/providers", (route) => {
		if (shared) reads++;
		return route.fulfill({ json: list() });
	});
	await page.route("**/v1/models/default-order", (route) => {
		order = route.request().postDataJSON().modelOrder;
		writes.push([reads >= 2, order]);
		return route.fulfill({ json: list() });
	});
	await page.route("**/v1/models/scenes", (route) => route.fulfill({ json: { scenes: [chat()] } }));
	await page.route("**/v1/models/scenes/chat", (route) => {
		chatOrder = route.request().postDataJSON().modelOrder;
		writes.push(chatOrder);
		return route.fulfill({ json: chat() });
	});
	await page.goto("/me/models/suppliers");
	const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
	await page.getByRole("button", { name: /^接入 ChatGPT \/ Codex/ }).click();
	await page.getByRole("button", { name: "使用 ChatGPT 继续" }).waitFor();
	const network = page.getByRole("button", { name: "本机代理" });
	await expect(network).toHaveText("默认网络");
	await capture(page, "connect");
	await network.click();
	const address = page.getByLabel("代理地址");
	await address.fill("http://127.0.0.1:1");
	await expect(network).toBeDisabled();
	await network.click({ force: true });
	await expect(address).toHaveValue("http://127.0.0.1:1");
	await expect(page.getByRole("button", { name: "使用 ChatGPT 继续" })).toBeDisabled();
	await click("测试并保存");
	await expect(page.getByText(/无法通过本机代理/)).toBeVisible();
	expect(changes).toEqual([]);
	await address.fill(proxy);
	await capture(page, "address");
	await click("测试并保存");
	await expect(page.getByText("连接成功，已保存")).toBeVisible();
	expect(changes).toEqual([proxy]);
	await capture(page, "saved");
	await click("使用 ChatGPT 继续");
	await expect(page.getByText("已获取 1 个模型")).toBeVisible();
	await capture(page, "effort");
	const effortField = page.getByRole("button", { name: /^推理强度:/ });
	await effortField.click();
	await expect(page.getByRole("option")).toHaveText(["自动", "low", "medium", "high", "xhigh"]);
	await expect(page.getByRole("option", { name: "xhigh" })).toBeInViewport({ ratio: 1 });
	await capture(page, "effort-menu");
	const fieldBox = await effortField.boundingBox();
	const popupBox = await page.getByRole("listbox", { name: "推理强度" }).locator("..").boundingBox();
	if (!fieldBox || !popupBox) throw Error("missing picker");
	expect(Math.abs(fieldBox.x - popupBox.x)).toBeLessThan(2);
	expect(Math.abs(fieldBox.width - popupBox.width)).toBeLessThan(2);
	await page.getByRole("option", { name: "xhigh" }).click();
	await expect(effortField).toHaveText("xhigh");
	expect(effort).toBe("xhigh");
	await page.reload();
	await expect(effortField).toHaveText("xhigh");
	await capture(page, "effort-selected");
	await expect(network).toHaveText(proxy);
	await network.click();
	await expect(address).toHaveValue(proxy);
	await capture(page, "configured");
	await address.fill("http://127.0.0.1:1");
	await click("测试并保存");
	await expect(page.getByText(/无法通过本机代理/)).toBeVisible();
	await click("取消");
	await expect(network).toHaveText(proxy);
	expect(changes).toEqual([proxy]);
	await network.click();
	await expect(address).toHaveValue(proxy);
	await click("测试连接");
	await expect(page.getByText("连接成功", { exact: true })).toBeVisible();
	await network.click();
	await click("恢复默认网络");
	await expect(network).toHaveText("默认网络");
	expect(changes).toEqual([proxy, null]);
	await click("设为主模型");
	await expect(page.getByText(/消耗 ChatGPT 订阅额度/)).toBeVisible();
	expect(nativeCalls).toEqual([]);
	await click("测试并设为主模型");
	await expect(page.getByText(/已将 .* 设为主模型/)).toBeVisible();
	expect(nativeCalls).toEqual([`test/selected/${model}`, `share/selected/${model}`]);
	expect(writes).toEqual([
		[true, ["selected", "old", "backup"]],
		["selected", "old-chat"],
	]);
});
