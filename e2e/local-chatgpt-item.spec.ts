import { expect, type Page, test } from "@playwright/test";
import type { CreateItemRequest, ItemDetail, ProviderList } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";

const sensitive = "Private local prompt";
const remoteAsset = "https://no-remote-preview.invalid/image";
const streamed = `Partial ![image](${remoteAsset})`;
const response = `${streamed} done.`;
const interruptedPrompt = "Start an answer to interrupt";
const interruptedPartial = "This first line was already visible.";
const staleDelta = "This line arrived from the stopped request.";
const replacementPrompt = "Change the direction now";
const replacementResponse = "I followed the new direction.";
const manualPrompt = "Stop this follow-up from the task menu";
const manualPartial = "This line remains after a manual stop.";
const providers: ProviderList = {
	platformModels: [],
	items: [
		{
			id: "prv_device",
			scope: "user",
			origin: "device",
			protocol: "openai-responses",
			enabled: true,
			name: "OpenAI",
			keyConfigured: false,
			isDefault: false,
			baseUrl: "",
			deviceName: "Test Mac",
			deviceStatus: "online",
			target: { kind: "device", deviceId: "local-device-one", endpointId: "granted-one" },
			models: ["test-chatgpt"],
			modelChoices: { "test-chatgpt": "mdl_device_one" },
			metadata: { "test-chatgpt": { name: "GPT Local", efforts: ["low", "high"] } },
		},
	],
};

test.use({ actionTimeout: 5000 });

async function localDesktop(page: Page) {
	const { sent } = await isolateChat(page, { locale: "en" });
	let deviceId = "local-device-one";
	let ownerId = person.id;
	await page.route("**/v1/me", (route) =>
		route.fulfill({
			json: {
				member: { ...person, id: ownerId },
				bot: { ...bot, ownerId },
				settings: { locale: "en", theme: "light" },
			},
		}),
	);
	await page.route("**/v1/me/sessions", (route) =>
		route.fulfill({
			json: {
				items: [
					{ deviceId, id: `session-${ownerId}-${deviceId}`, deviceName: "Test Mac", platform: "macos", current: true },
				],
			},
		}),
	);
	await page.route("**/v1/items", (route) => route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } }));
	await page.route("**/v1/providers", (route) => route.fulfill({ json: providers }));
	await page.setViewportSize({ width: 1240, height: 820 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	const received: Array<{ id: string; accountId: string; model: string; effort?: string; messages: unknown[] }> = [];
	const stopped: string[] = [];
	const cloudWrites: string[] = [];
	const previewFetches: string[] = [];
	await page.exposeFunction("receiveLocalPrompt", (request: (typeof received)[number]) => received.push(request));
	await page.exposeFunction("receiveLocalStop", (id: string) => stopped.push(id));
	await page.exposeFunction("recordModelChange", (command: string) => cloudWrites.push(command));
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		if (
			path.startsWith("/v1/") &&
			(path.startsWith("/v1/items/local-") ||
				(request.method() !== "GET" && /^\/v1\/(?:providers|models)\b/.test(path)) ||
				request.postData()?.includes(sensitive) ||
				/local-account-|@example\.test|granted-one/.test(request.postData() ?? ""))
		) {
			cloudWrites.push(path);
		}
		if (request.url() === remoteAsset) previewFetches.push(request.url());
	});
	await page.addInitScript(
		({
			streamed,
			response,
			interruptedPrompt,
			interruptedPartial,
			staleDelta,
			replacementPrompt,
			replacementResponse,
			manualPrompt,
			manualPartial,
		}) => {
			Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
			const offsets = new Map<number, (value: { index: number; message?: string; end?: boolean }) => void>();
			const stops = new Map<string, () => void>();
			let finishInterrupted: (() => void) | undefined;
			let callback = 0;
			const fixture = window as Window & {
				receiveLocalPrompt?: (record: unknown) => Promise<void>;
				receiveLocalStop?: (id: string) => Promise<void>;
				recordModelChange?: (command: string) => Promise<void>;
			};
			Object.assign(window, {
				__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
				__TAURI_INTERNALS__: {
					metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
					transformCallback(handler: (value: { index: number; message?: string; end?: boolean }) => void) {
						offsets.set(++callback, handler);
						return callback;
					},
					unregisterCallback(id: number) {
						offsets.delete(id);
					},
					async invoke(
						command: string,
						args: {
							id?: string;
							onDelta?: { id: number };
							request?: { id: string; messages: Array<{ content: string }> };
						},
					) {
						switch (command) {
							case "get_desktop_refresh_token":
								return "browser-fixture";
							case "chatgpt_provider_read":
								return {
									name: "OpenAI",
									saved: true,
									accounts: ["one", "two"].map((suffix) => ({
										id: `local-account-${suffix}`,
										email: `tester-${suffix}@example.test`,
										...(suffix === "one" ? { botModel: "test-chatgpt", botEndpointId: "granted-one" } : {}),
										status: "connected",
										models: [{ id: "test-chatgpt", label: "GPT Local", efforts: ["low", "high"] }],
									})),
								};
							case "chatgpt_provider_run": {
								const { request, onDelta } = args;
								if (!request || !onDelta) throw "invalid_request";
								await fixture.receiveLocalPrompt?.(request);
								return new Promise((resolve, reject) => {
									const emit = offsets.get(onDelta.id);
									const last = request.messages.at(-1)?.content;
									const partial =
										last === interruptedPrompt ? interruptedPartial : last === manualPrompt ? manualPartial : streamed;
									emit?.({ index: 0, message: partial });
									const finish = (index = 1) => {
										stops.delete(request.id);
										emit?.({ index, end: true });
									};
									if (last === replacementPrompt) finishInterrupted?.();
									const timer =
										last !== interruptedPrompt && last !== manualPrompt
											? window.setTimeout(() => {
													finish();
													resolve({ text: last === replacementPrompt ? replacementResponse : response });
												}, 400)
											: undefined;
									stops.set(request.id, () => {
										clearTimeout(timer);
										if (last === interruptedPrompt) {
											// Deliver the already-buffered delta and the old rejection after its replacement starts.
											finishInterrupted = () => {
												emit?.({ index: 1, message: staleDelta });
												finish(2);
												reject("request_cancelled");
											};
											return;
										}
										finish();
										reject("request_cancelled");
									});
								});
							}
							case "chatgpt_provider_stop":
								if (args.id) await fixture.receiveLocalStop?.(args.id);
								stops.get(args.id ?? "")?.();
								return true;
							case "chatgpt_provider_share":
							case "chatgpt_provider_save":
							case "chatgpt_provider_test":
								await fixture.recordModelChange?.(command);
								return null;
							default:
								return null;
						}
					},
				},
			});
		},
		{
			streamed,
			response,
			interruptedPrompt,
			interruptedPartial,
			staleDelta,
			replacementPrompt,
			replacementResponse,
			manualPrompt,
			manualPartial,
		},
	);
	return {
		sent,
		received,
		stopped,
		cloudWrites,
		previewFetches,
		scope(owner: string, device: string) {
			ownerId = owner;
			deviceId = device;
		},
	};
}

async function chooseLocal(page: Page) {
	await expect(page).toHaveURL(/\/tasks\/new$/);
	await page.getByRole("button", { name: /^Model / }).click();
	const local = page.getByRole("menuitemradio").filter({ hasText: "tester-two@example.test" });
	await expect(local).toContainText("Text only");
	await expect(local).toContainText("main assistant receives excerpts");
	await local.click();
	await page.getByRole("button", { name: /Reasoning effort/ }).click();
	await page.getByRole("menuitemradio", { name: "High" }).click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(page.getByRole("checkbox", { name: /Sync with my main assistant/ })).toHaveCount(0);
}

test("a granted subscription uses the ordinary item request, while a same-name account stays text only", async ({
	page,
}) => {
	const { received, cloudWrites } = await localDesktop(page);
	const id = "cnv_01KB0ARAWXPFTM03DCVG0SNB2H";
	const item: ItemDetail = {
		id,
		source: "conversation",
		title: "Read the project files",
		state: "running",
		botMemberId: bot.id,
		conversationId: id,
		startedAt: person.createdAt,
		endedAt: null,
		result: null,
		failureReason: null,
		instruction: null,
		steps: [],
		cancellable: false,
		pausable: false,
	};
	const created: CreateItemRequest[] = [];
	await page.route("**/v1/items", (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		created.push(route.request().postDataJSON());
		return route.fulfill({ json: { item, conversation: { ...conversation, id, isPrimary: false, pinned: false } } });
	});
	await page.route(`**/v1/items/${id}`, (route) => route.fulfill({ json: item }));
	await page.route(`**/v1/conversations/${id}/messages*`, (route) =>
		route.fulfill({
			json: {
				items: [{ ...message("turn-01", item.title, true), conversationId: id }],
				nextCursor: null,
				hasMore: false,
			},
		}),
	);
	await page.goto("/tasks/new");
	await page.getByRole("button", { name: /^Model / }).click();
	const models = page.getByRole("menuitemradio").filter({ hasText: "GPT Local" });
	const granted = models.filter({ hasText: "tester-one@example.test" });
	await expect(granted).toContainText("Test Mac");
	await expect(models).toHaveCount(2);
	await expect(models.filter({ hasText: "tester-two@example.test" })).toContainText("Text only");
	await granted.click();
	await page.getByRole("button", { name: /Reasoning effort/ }).click();
	await page.getByRole("menuitemradio", { name: "High" }).click();
	const composer = page.getByRole("textbox").last();
	await composer.fill(item.title);
	await composer.press("Enter");
	await expect(page).toHaveURL(new RegExp(`/tasks/${id}$`));
	await expect(page.getByRole("log").getByText(item.title, { exact: true })).toBeVisible();
	expect(created).toMatchObject([
		{ body: item.title, modelChoice: "mdl_device_one", effort: "high", clientNonce: expect.any(String) },
	]);
	expect(received).toEqual([]);
	expect(cloudWrites).toEqual([]);
});

test("desktop items run through the selected ChatGPT account and deliver only completed replies", async ({
	page,
}, testInfo) => {
	const { sent, received, stopped, cloudWrites, previewFetches, scope: switchTo } = await localDesktop(page);
	await page.goto("/tasks");
	const create = page.getByRole("button", { name: "Create", exact: true });
	await page.route("**/v1/items/local-result", (route) => route.fulfill({ json: { ok: true } }));
	await expect(create).not.toHaveAttribute("aria-haspopup", "menu");
	await create.click();
	await expect(page).toHaveURL(/\/tasks$/);
	await expect(page.getByRole("textbox").last()).toHaveValue("Schedule this task for me: ");
	await page.goto("/tasks/new");
	await chooseLocal(page);
	const first = page.getByRole("textbox").last();
	await first.fill(sensitive);
	await page.screenshot({ path: testInfo.outputPath("local-model-picker.png"), animations: "disabled" });
	await first.press("Enter");
	await expect(page).toHaveURL(/\/tasks\/local-[a-f\d-]+$/);
	const created = page.url();
	const composer = page.getByRole("textbox", { name: "Message ChatGPT" });
	await expect(page.getByRole("main").getByText(response, { exact: true })).toBeVisible();
	expect(received[0]).toMatchObject({
		accountId: "local-account-two",
		model: "test-chatgpt",
		effort: "high",
		messages: [{ role: "user", content: sensitive }],
	});
	await page.reload();
	await expect(page.getByRole("main").getByText(response, { exact: true })).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("local-task.png"), animations: "disabled" });
	const send = page.getByRole("button", { name: "Send", exact: true });
	await expect(send).toHaveCount(0);
	const width = await composer.evaluate((node) => node.clientWidth);
	await composer.fill("  ");
	await expect(send).toHaveCount(0);
	await composer.fill(interruptedPrompt);
	await expect(send).toBeEnabled();
	expect(await composer.evaluate((node) => node.clientWidth)).toBe(width);
	await composer.press("Enter");
	await expect(page.getByText(interruptedPartial, { exact: true })).toBeVisible();
	await expect(composer).toHaveValue("");
	await expect(send).toHaveCount(0);
	await composer.fill(replacementPrompt);
	await expect(send).toBeEnabled();
	await page.screenshot({ path: testInfo.outputPath("local-task-follow-up.png"), animations: "disabled" });
	await send.click();
	await expect(page.getByRole("main").getByText(replacementResponse, { exact: true })).toBeVisible();
	await expect(page.getByText(interruptedPartial, { exact: true })).toBeVisible();
	await expect(page.getByText(staleDelta)).toHaveCount(0);
	await expect(page.getByRole("alert")).toHaveCount(0);
	expect(stopped).toEqual([received[1]?.id]);
	expect(received[2]?.messages).toEqual([
		{ role: "user", content: sensitive },
		{ role: "assistant", content: response },
		{ role: "user", content: interruptedPrompt },
		{ role: "assistant", content: `[Incomplete response]\n${interruptedPartial}` },
		{ role: "user", content: replacementPrompt },
	]);
	await composer.fill(manualPrompt);
	await composer.press("Enter");
	await expect(page.getByText(manualPartial, { exact: true })).toBeVisible();
	const taskMenu = page.getByRole("heading", { name: sensitive, exact: true }).getByRole("button", { name: sensitive });
	await taskMenu.click({ button: "right" });
	const stop = page.getByRole("menuitem", { name: "Stop response" });
	await expect(stop).toBeFocused();
	await page.screenshot({ path: testInfo.outputPath("local-task-stop-menu.png"), animations: "disabled" });
	await stop.press("Escape");
	await taskMenu.press("Shift+F10");
	await stop.press("Enter");
	await expect(page.getByRole("alert")).toContainText("Response stopped");
	await expect(page.getByText(manualPartial, { exact: true })).toBeVisible();
	expect(stopped).toEqual([received[1]?.id, received[3]?.id]);
	await page.reload();
	await expect(page.getByText(interruptedPartial, { exact: true })).toBeVisible();
	await expect(page.getByRole("main").getByText(replacementResponse, { exact: true })).toBeVisible();
	await expect(page.getByText(manualPartial, { exact: true })).toBeVisible();
	const cloudOutbox = await page.evaluate(async () => {
		if (!(await indexedDB.databases()).some(({ name }) => name === "yonder-chat")) return [];
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const open = indexedDB.open("yonder-chat");
			open.onsuccess = () => resolve(open.result);
			open.onerror = () => reject(open.error);
		});
		const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
			const list = db.transaction("records").objectStore("records").getAllKeys();
			list.onsuccess = () => resolve(list.result);
			list.onerror = () => reject(list.error);
		});
		db.close();
		return keys.filter((key) => typeof key === "string" && key.startsWith("outbox:"));
	});
	expect(cloudOutbox).toEqual([]);

	for (const scope of ["device", "owner"] as const) {
		switchTo(
			scope === "owner" ? "other-local-owner" : person.id,
			scope === "device" ? "local-device-two" : "local-device-one",
		);
		await page.reload();
		await expect(page.getByText("This item is unavailable on this device.")).toBeVisible();
		await expect(create).toBeVisible();
		await expect(page.getByText(sensitive, { exact: true })).toHaveCount(0);
	}

	switchTo(person.id, "local-device-one");
	await page.goto(created);
	await expect(page.getByRole("main").getByText(response, { exact: true })).toBeVisible();
	await page.goto("/tasks");
	await expect(create).toBeVisible();
	await expect(page.getByText(sensitive, { exact: true })).toHaveCount(0);
	await page.goto(created);
	await expect(page.getByRole("main").getByText(manualPartial, { exact: true })).toBeVisible();
	expect(sent).toEqual([]);
	expect(cloudWrites).toEqual(["/v1/items/local-result", "/v1/items/local-result"]);
	expect(previewFetches).toEqual([]);
});

test("a local item link opens the shared composer and a failed delivery can be retried after reload", async ({
	page,
}) => {
	const { received } = await localDesktop(page);
	const shared: unknown[] = [];
	await page.route("**/v1/items/local-result", (route) => {
		shared.push(route.request().postDataJSON());
		return route.fulfill(shared.length === 1 ? { status: 503, json: {} } : { json: { ok: true } });
	});
	await page.goto("/tasks/local-new");
	await chooseLocal(page);
	async function send(text: string) {
		const composer = page.getByRole("textbox").last();
		await composer.fill(text);
		await composer.press("Enter");
	}
	await send(sensitive);
	await expect(page.getByRole("main").getByText(response, { exact: true })).toBeVisible();
	const retry = page.getByRole("button", { name: "Try again", exact: true });
	await expect(retry).toBeVisible();
	await page.reload();
	await retry.click();
	await expect(page.getByRole("alert")).toHaveCount(0);
	const first = {
		ownerId: person.id,
		deviceId: "local-device-one",
		sessionId: `session-${person.id}-local-device-one`,
		taskId: page.url().split("/").at(-1),
		resultId: received[0]?.id,
		turn: 2,
		model: "GPT Local",
		request: sensitive,
		result: response,
		originalLengths: {},
	};
	expect(shared).toEqual([first, first]);
	await page.getByRole("button", { name: /^Model GPT Local/ }).click();
	await page.getByRole("menuitemradio").filter({ hasText: "tester-one@example.test" }).click();
	const confirm = page.getByRole("dialog", { name: "Switch ChatGPT accounts?" });
	await expect(confirm).toContainText("tester-one@example.test");
	await confirm.getByRole("button", { name: "Switch account", exact: true }).click();
	await page.getByRole("button", { name: /^Reasoning effort/ }).click();
	await page.getByRole("menuitemradio", { name: "Low" }).click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await send(interruptedPrompt);
	await expect(page.getByText(interruptedPartial, { exact: true })).toBeVisible();
	await send(replacementPrompt);
	await expect(page.getByRole("main").getByText(replacementResponse, { exact: true })).toBeVisible();
	await expect.poll(() => shared.length).toBe(3);
	expect(received[2]).toMatchObject({ accountId: "local-account-one", effort: "low" });
	expect(shared[2]).toEqual({
		...first,
		resultId: received[2]?.id,
		turn: 6,
		latestRequest: replacementPrompt,
		result: replacementResponse,
	});
});

test("an unsupported attachment remains in the draft without any cloud upload or run", async ({ page }) => {
	const { received, cloudWrites } = await localDesktop(page);
	const uploads: string[] = [];
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (request.method() === "POST" && /upload|attachment|\/v1\/items/.test(url.pathname)) uploads.push(url.pathname);
	});
	await page.goto("/tasks/new");
	await chooseLocal(page);
	const composer = page.getByRole("textbox").last();
	await composer.fill(sensitive);
	await page
		.getByLabel("Upload files", { exact: true })
		.setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
	await expect(page.locator(".composer-file")).toHaveCount(1);
	await composer.press("Enter");
	await expect(page.getByText(/This model accepts text only/)).toBeVisible();
	await expect(page).toHaveURL(/\/tasks\/new$/);
	await expect(composer).toHaveValue(sensitive);
	await expect(page.locator(".composer-file")).toHaveCount(1);
	expect(received).toEqual([]);
	expect(cloudWrites).toEqual([]);
	expect(uploads).toEqual([]);
});
