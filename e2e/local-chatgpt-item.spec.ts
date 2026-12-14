import { expect, type Page, test } from "@playwright/test";
import { isolateChat, person } from "./chat-fixture.ts";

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

test.use({ actionTimeout: 5000 });

async function localDesktop(page: Page) {
	const { sent } = await isolateChat(page, { locale: "en" });
	let deviceId = "local-device-one";
	let ownerId = person.id;
	await page.route("**/v1/me", (route) =>
		route.fulfill({ json: { member: { ...person, id: ownerId }, settings: { locale: "en", theme: "light" } } }),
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
	await page.setViewportSize({ width: 1240, height: 820 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	const received: Array<{ id: string; accountId: string; model: string; effort?: string; messages: unknown[] }> = [];
	const stopped: string[] = [];
	const cloudWrites: string[] = [];
	const previewFetches: string[] = [];
	await page.exposeFunction("receiveLocalPrompt", (request: (typeof received)[number]) => received.push(request));
	await page.exposeFunction("receiveLocalStop", (id: string) => stopped.push(id));
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		if (
			path.startsWith("/v1/") &&
			(path.startsWith("/v1/items/local-") ||
				request.postData()?.includes(sensitive) ||
				request.postData()?.includes("local-account-"))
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

test("desktop items run through the selected local ChatGPT account and keep their transcript on this device", async ({
	page,
}, testInfo) => {
	const { sent, received, stopped, cloudWrites, previewFetches, scope: switchTo } = await localDesktop(page);
	await page.goto("/tasks");
	const create = page.getByRole("button", { name: "Create", exact: true });
	await expect(create).toHaveAttribute("aria-haspopup", "menu");
	await create.click();
	await page.getByRole("menuitem", { name: "New local item" }).click();
	const secondAccount = page.getByRole("listitem").filter({ hasText: "tester-two@example.test" }).getByRole("radio");
	await expect(secondAccount).toHaveAccessibleDescription(/tester-two@example.test/);
	await secondAccount.check();
	await page.getByRole("button", { name: /Reasoning effort/ }).click();
	await page.getByRole("option", { name: "High" }).click();
	await page.screenshot({ path: testInfo.outputPath("local-model-picker.png"), animations: "disabled" });
	await page.getByRole("main").getByRole("button", { name: "Create", exact: true }).click();
	await expect(page).toHaveURL(/\/tasks\/local-[a-f\d-]+$/);
	const created = page.url();
	const composer = page.getByRole("textbox", { name: "Message ChatGPT" });
	await composer.fill(sensitive);
	await composer.press("Enter");
	await expect(page.getByText(response, { exact: true })).toBeVisible();
	expect(received[0]).toMatchObject({
		accountId: "local-account-two",
		model: "test-chatgpt",
		effort: "high",
		messages: [{ role: "user", content: sensitive }],
	});
	await page.reload();
	await expect(page.getByText(response, { exact: true })).toBeVisible();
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
	await expect(page.getByText(replacementResponse, { exact: true })).toBeVisible();
	await expect(page.getByText(interruptedPartial, { exact: true })).toBeVisible();
	await expect(page.getByText(staleDelta)).toHaveCount(0);
	await expect(page.getByRole("alert")).toHaveCount(0);
	expect(stopped).toEqual([received[1]?.id]);
	expect(received[2]?.messages).toEqual([
		{ role: "user", content: sensitive },
		{ role: "assistant", content: response },
		{ role: "user", content: interruptedPrompt },
		{ role: "assistant", content: interruptedPartial },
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
	await expect(page.getByText(replacementResponse, { exact: true })).toBeVisible();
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
		await expect(page.getByText("This local item is unavailable on this device.")).toBeVisible();
		await expect(create).toHaveAttribute("aria-haspopup", "menu");
		await expect(page.getByText(sensitive, { exact: true })).toHaveCount(0);
	}

	switchTo(person.id, "local-device-one");
	await page.goto(created);
	await expect(page.getByText(response, { exact: true })).toBeVisible();
	const row = page.getByRole("button", { name: /Private local prompt GPT Local/ });
	await row.click({ button: "right" });
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
	await expect(page).toHaveURL(/\/tasks$/);
	await expect(row).toHaveCount(0);
	expect(sent).toEqual([]);
	expect(cloudWrites).toEqual([]);
	expect(previewFetches).toEqual([]);
});

test("a local item shares only completed replies by choice, retaining a failed delivery for retry", async ({
	page,
}) => {
	const { received } = await localDesktop(page);
	const shared: unknown[] = [];
	await page.route("**/v1/items/local-result", (route) => {
		shared.push(route.request().postDataJSON());
		return route.fulfill(shared.length === 1 ? { status: 503, json: {} } : { json: { ok: true } });
	});
	await page.goto("/tasks/local-new");
	const permission = page.getByRole("checkbox", { name: /Sync with my main Bot/ });
	await expect(permission).not.toBeChecked();
	await page.getByRole("main").getByRole("button", { name: "Create", exact: true }).click();
	const composer = page.getByRole("textbox", { name: "Message ChatGPT" });
	async function send(text: string) {
		await composer.fill(text);
		await composer.press("Enter");
	}
	await send(sensitive);
	await expect(page.getByText(response, { exact: true })).toBeVisible();
	expect(shared).toEqual([]);
	const model = page.getByRole("button", { name: "Model", exact: true });
	const save = page.getByRole("button", { name: "Save", exact: true });
	await model.click();
	await permission.check();
	await save.click();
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
	};
	expect(shared).toEqual([first, first]);
	await send(interruptedPrompt);
	await expect(page.getByText(interruptedPartial, { exact: true })).toBeVisible();
	await send(replacementPrompt);
	await expect(page.getByText(replacementResponse, { exact: true })).toBeVisible();
	await expect.poll(() => shared.length).toBe(3);
	expect(shared[2]).toEqual({
		...first,
		resultId: received[2]?.id,
		turn: 6,
		latestRequest: replacementPrompt,
		result: replacementResponse,
	});
	await model.click();
	await permission.uncheck();
	await save.click();
	await send("Keep this new reply local");
	await expect(page.getByText(response, { exact: true })).toHaveCount(2);
	expect(shared).toHaveLength(3);
});
