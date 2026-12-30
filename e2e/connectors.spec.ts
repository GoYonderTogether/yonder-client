import { expect, type Page, test, type WebSocketRoute } from "@playwright/test";
import type { ConnectorCommand, ConnectorDefinition, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { isolateChat } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";

const catalog: ConnectorDefinition[] = (["local-files", "computer-control"] as const).map((id) => ({
	id,
	name: id,
	description: id,
	kind: "device",
	platforms: ["macos", "windows", "linux"],
}));

function device(id: string, name: string, platform: DeviceSummary["platform"], current = false): DeviceSummary {
	return { id, name, platform, current, status: "online", lastSeenAt: "2026-11-19T00:00:00Z", appVersion: "0.3.0" };
}

const browser = device("web", "Chrome", "web", true);
const phone = device("ios", "iPhone", "ios");
const mac = device("mac", "MacBook Pro", "macos");
const work = device("work", "工作室的桌面电脑", "windows");
const home = { ...device("home", "家用工作站桌面电脑", "windows"), status: "offline" as const };

function grant(id: string, connectorId: ConnectorInstance["connectorId"], on: DeviceSummary): ConnectorInstance {
	return {
		id,
		connectorId,
		deviceId: on.id,
		deviceName: on.name,
		name: on.name,
		scope: "device",
		capabilities: { fileTools: connectorId === "computer-control", terminal: false },
		revision: 1,
		status: on.status,
		currentDevice: false,
		createdAt: "2026-11-27T00:00:00Z",
	};
}

async function setupDirectory(page: Page, items: DeviceSummary[], grants: ConnectorInstance[] = []) {
	await isolateChat(page);
	await page.route("**/v1/mail/providers", (route) => route.fulfill({ json: { items: [] } }));
	await page.route(
		(url) => url.pathname === "/v1/connectors/catalog",
		(route) => route.fulfill({ json: { items: catalog } }),
	);
	await page.route(
		(url) => url.pathname === "/v1/connectors",
		(route) => route.fulfill({ json: { items: grants } }),
	);
	await page.route("**/v1/devices", (route) => route.fulfill({ json: { items } }));
}

async function openDirectory(page: Page, items: DeviceSummary[], grants: ConnectorInstance[] = []) {
	await setupDirectory(page, items, grants);
	await page.goto("/me/connectors");
}

async function openConnectors(page: Page, items: DeviceSummary[], grants: ConnectorInstance[] = []) {
	await openDirectory(page, items, grants);
	await page.locator("[data-connector-directory]").getByRole("button", { name: "设备应用权限", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
}

test("system apps retain all platforms, scope shared grants and separate custom connectors", async ({ page }) => {
	await setupDirectory(
		page,
		[browser, mac],
		[grant("files", "local-files", mac), { ...grant("personal", "custom:desk", mac), name: "Desk" }],
	);
	const full: ConnectorDefinition[] = [
		...catalog,
		{ id: "apple-calendar", name: "Calendar", kind: "device", description: "", platforms: ["ios", "macos"] },
		{ id: "apple-mail", name: "Mail", kind: "device", description: "", platforms: ["macos"] },
		{ id: "android-photos", name: "Photos", kind: "device", description: "", platforms: ["android"] },
	];
	await page.route(
		(url) => url.pathname === "/v1/connectors/catalog",
		(route) => route.fulfill({ json: { items: full } }),
	);
	await page.goto("/me/connectors");
	const directory = page.locator("[data-connector-directory]");
	await page.getByRole("button", { name: "更多浏览方式" }).click();
	const nav = directory.getByRole("radiogroup", { name: "连接器分类" });
	await expect(nav.locator("label")).toHaveText(["推荐", "系统能力", "自定义"]);
	await nav.getByRole("radio", { name: "自定义" }).check();
	await expect(directory.getByRole("button", { name: /Desk$/ })).toBeVisible();
	await expect(directory.getByRole("button", { name: /电脑文件/ })).toHaveCount(0);
	await nav.getByRole("radio", { name: "系统能力" }).check();
	await expect(directory.getByRole("button", { name: /Desk$/ })).toHaveCount(0);
	const group = (name: string) =>
		directory.locator("section[data-list-group]").filter({ has: page.getByRole("heading", { name, exact: true }) });
	const select = async (name: string) => {
		const tab = directory.getByRole("group", { name: "按系统筛选" }).getByRole("button", { name, exact: true });
		await tab.click();
		await expect(tab).toHaveAttribute("aria-pressed", "true");
	};
	await select("Apple 设备（iOS / macOS）");
	const apple = group("Apple 设备（iOS / macOS）");
	await expect(apple.getByRole("button", { name: /Apple 日历/ })).toHaveCount(1);
	await expect(apple.getByRole("button", { name: /Apple 邮件/ })).toContainText("仅限 macOS");
	await expect(apple.getByRole("button", { name: "已连接 · 电脑文件" })).toBeVisible();
	await select("Android");
	await expect(group("Android").getByRole("button")).toHaveCount(1);
	await select("Linux");
	await group("Linux").getByRole("button", { name: "连接 · 终端与开发" }).click();
	const dialog = page.getByRole("dialog").filter({ hasText: "--terminal" }).last();
	await expect(dialog).toBeVisible();
	await expect(dialog.getByText(/--file-tools/)).toHaveCount(0);
	await dialog.getByRole("button", { name: "关闭", exact: true }).click();
	await select("Windows");
	await group("Windows").getByRole("button", { name: "连接 · 电脑文件" }).click();
	await page.getByRole("button", { name: "连接其他设备", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/connectors\/connect\?platform=windows$/);
});

test("device management opens permissions for the selected computer only", async ({ page }) => {
	await setupDirectory(page, [browser, mac, work], [grant("work_read", "local-files", work)]);
	await page.goto("/me/devices");
	await page.getByRole("button", { name: `管理 ${work.name} 的应用授权`, exact: true }).click();
	await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
	const nav = page.getByRole("navigation", { name: "设备" });
	await expect(nav.getByRole("button", { name: work.name, pressed: true })).toBeVisible();
	await expect(
		page.getByRole("region", { name: work.name }).getByRole("switch", { name: /电脑文件.*仅可读取/ }),
	).toBeChecked();
	await expect(page.getByRole("region", { name: mac.name })).toHaveCount(0);
});

test("leaving local app recommendations preserves existing grants without writing", async ({ page }) => {
	// The welcome page only offers connectors the current native host can configure.
	await simulateDesktopListHost(page);
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
	});
	const local = { ...mac, current: true };
	await setupDirectory(page, [local, work], [{ ...grant("local_read", "local-files", local), currentDevice: true }]);
	await page.route("**/v1/me/sessions", (route) =>
		route.fulfill({ json: { items: [{ id: "ses_mac", deviceId: local.id, current: true }] } }),
	);
	const writes: string[] = [];
	page.on("request", (request) => {
		if (request.method() !== "GET" && new URL(request.url()).pathname.startsWith("/v1/connectors")) {
			writes.push(request.method());
		}
	});
	await page.goto("/me/devices");
	for (const action of ["暂时跳过", "完成"]) {
		await page.getByRole("button", { name: "为本机连接应用", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/devices\/welcome$/);
		await expect(page.getByRole("button", { name: "已连接 · 电脑文件" })).toBeVisible();
		await page.getByRole("button", { name: action, exact: true }).click();
		await expect(page).toHaveURL(/\/me\/devices$/);
	}
	expect(writes).toEqual([]);
});

test("device filters list only supported devices, then adding a device", async ({ page }, info) => {
	await openConnectors(page, [browser, phone, mac]);
	const nav = page.getByRole("navigation", { name: "设备" });
	await expect(nav.getByRole("button")).toHaveText(["全部", mac.name, "连接其他设备"]);
	await expect(nav.getByRole("button", { name: "全部" })).toHaveAttribute("aria-pressed", "true");
	const section = page.getByRole("region", { name: mac.name });
	await expect(section.getByRole("switch")).toHaveCount(4);
	await expect(section.getByRole("switch", { name: /电脑文件/ })).not.toBeChecked();
	await expect(page.getByRole("region", { name: /Chrome|iPhone/ })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("connectors-overview.png") });
});

test("a narrow screen filters individual devices on the same platform", async ({ page }, info) => {
	await page.setViewportSize({ width: 390, height: 450 });
	await openConnectors(page, [browser, mac, work, home, phone]);
	const nav = page.getByRole("navigation", { name: "设备" });
	await expect(nav.getByRole("button")).toHaveText(["全部", mac.name, work.name, home.name, "连接其他设备"]);
	await nav.getByRole("button", { name: home.name }).click();
	await expect(page.getByRole("region", { name: home.name })).toBeVisible();
	await expect(page.getByRole("region", { name: work.name })).toHaveCount(0);
	await nav.getByRole("button", { name: home.name }).press("ArrowLeft");
	await expect(nav.getByRole("button", { name: work.name, pressed: true })).toBeFocused();
	await expect(page.getByRole("region", { name: work.name })).toBeVisible();
	await expect(page.getByRole("region", { name: home.name })).toHaveCount(0);
	await expect(page.getByRole("region", { name: mac.name })).toHaveCount(0);
	await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
	await page.screenshot({ path: info.outputPath("connectors-narrow-tabs.png") });
});

test("file access and independent controls per device, including offline revocation", async ({ page }, info) => {
	const removed: string[] = [];
	const grants = [
		grant("con_read", "local-files", mac),
		grant("con_home", "local-files", home),
		grant("con_home_w", "computer-control", home),
	];
	await openConnectors(page, [browser, mac, work, home], grants);
	// Registered after the chat fixture so this route, not its catch-all, answers the removal.
	await page.route(/\/v1\/connectors\/con_/, (route) => {
		const id = route.request().url().split("/").at(-1) ?? "";
		removed.push(id);
		const index = grants.findIndex((grant) => grant.id === id);
		if (index >= 0) grants.splice(index, 1);
		return route.fulfill({ json: { ok: true } });
	});
	await page
		.locator("summary")
		.filter({ hasText: /离线设备/ })
		.click();
	const offline = page.getByRole("region", { name: home.name });
	await expect(offline.getByRole("heading", { name: home.name })).toBeVisible();
	await expect(offline.getByText(/离线/).first()).toBeVisible();
	const offlineFiles = offline.getByRole("switch", { name: /电脑文件/ });
	await expect(offlineFiles).toBeChecked();
	await expect(offline.getByRole("switch", { name: /终端/ })).toBeDisabled();
	const device = page.getByRole("region", { name: mac.name });
	await expect(device.getByRole("switch")).toHaveCount(4);
	const read = device.getByRole("switch", { name: /电脑文件/ });
	await expect(read).toBeChecked();
	await expect(read).toHaveAccessibleName(/仅可读取/);
	await expect(device.getByRole("checkbox")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("computer-access-sheet.png") });
	await read.click();
	await expect.poll(() => removed).toEqual(["con_read"]);
	await expect(read).not.toBeChecked();
	await offlineFiles.click();
	await expect.poll(() => removed).toEqual(["con_read", "con_home_w", "con_home"]);
	await expect(offlineFiles).not.toBeChecked();
});

const mergedAppleCatalog = [
	["apple-contacts", "Apple 通讯录"],
	["apple-reminders", "Apple 提醒事项"],
	["apple-notes", "Apple 备忘录"],
	["apple-music", "Apple 音乐"],
	["apple-mail", "Apple 邮件"],
] as const;

for (const [platform, paired] of [
	["macos", false],
	["ios", false],
	["macos", true],
] as const) {
	test(`${platform} ${paired ? "merged Reminders" : "Apple connector"}: system permission, switch on, run a command, switch off`, async ({
		page,
	}, info) => {
		await isolateChat(page, { items: [] });
		const isMac = platform === "macos";
		const connector = paired ? "apple-reminders" : isMac ? "apple-calendar" : "apple-photos";
		const name = paired ? "Apple 提醒事项" : isMac ? "Apple 日历" : "Apple 相册";
		const connectorIds = paired ? [connector, "apple-reminders-write" as const] : [connector];
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.setViewportSize({ width: isMac ? 1180 : 390, height: 770 });
		const target = device("dev_apple", isMac ? "MacBook Pro" : "iPhone", platform, true);
		const instance: ConnectorInstance = {
			...grant("con_apple", connector, target),
			capabilities: { fileTools: false, terminal: false, browser: false },
			currentDevice: true,
			status: "offline",
		};
		const pairedDefinitions = mergedAppleCatalog.flatMap(([brand]) =>
			[brand, `${brand}-write` as const].map(
				(id): ConnectorDefinition => ({ id, brand, name: "", description: "", kind: "device", platforms: ["macos"] }),
			),
		);
		await page.route("**/v1/devices", (route) => route.fulfill({ json: { items: [target] } }));
		await page.route("**/v1/me/sessions", (route) =>
			route.fulfill({ json: { items: [{ id: "ses_apple", current: true }] } }),
		);
		await page.route(
			(url) => url.pathname === "/v1/connectors/catalog",
			(route) => {
				const items: ConnectorDefinition[] = paired
					? pairedDefinitions
					: [
							{ id: "apple-calendar", name: "", description: "", kind: "device", platforms: ["ios", "macos"] },
							{ id: "apple-photos", name: "", description: "", kind: "device", platforms: ["ios", "macos"] },
							{ id: "apple-notes", name: "", description: "", kind: "device", platforms: ["macos"] },
						];
				return route.fulfill({ json: { items } });
			},
		);
		const created: string[] = [];
		const removed: string[] = [];
		const current = new Map<string, ConnectorInstance>();
		await page.route(
			(url) => url.pathname === "/v1/connectors",
			(route) => {
				if (route.request().method() === "POST") {
					const body = route.request().postDataJSON() as Pick<ConnectorInstance, "connectorId" | "deviceId">;
					expect(body.deviceId).toBe(target.id);
					expect(connectorIds).toContain(body.connectorId);
					created.push(body.connectorId);
					const saved =
						body.connectorId === connector
							? instance
							: { ...instance, id: "con_apple_write", connectorId: body.connectorId };
					current.set(saved.id, saved);
					return route.fulfill({ json: saved });
				}
				return route.fulfill({ json: { items: [...current.values()] } });
			},
		);
		await page.route("**/v1/connectors/con_apple*", (route) => {
			expect(route.request().method()).toBe("DELETE");
			const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
			const saved = current.get(id);
			if (saved) removed.push(saved.connectorId);
			current.delete(id);
			return route.fulfill({ json: { ok: true } });
		});
		let socket: WebSocketRoute | undefined;
		let ready: string[] = [];
		await page.routeWebSocket("**/v1/realtime*", (connection) => {
			socket = connection;
			connection.onMessage((raw) => {
				const body = JSON.parse(String(raw));
				if (body.type !== "connector.ready") return;
				const next = (body.connections as { id: string }[]).map(({ id }) => id).sort();
				if (next.join() === ready.join()) return;
				ready = next;
				for (const [id, saved] of current)
					current.set(id, { ...saved, status: ready.includes(id) ? "online" : "offline" });
				connection.send(
					JSON.stringify({ type: "connectors.changed", eventId: crypto.randomUUID(), at: new Date().toISOString() }),
				);
			});
		});
		await page.addInitScript(
			({ isMac, paired, scopeIds }) => {
				Object.defineProperty(navigator, "userAgent", {
					value: isMac
						? "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)"
						: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
				});
				localStorage.setItem("dev.yonder.desktop.refresh-token", "apple-connector-browser-fixture");
				// This flow exercises Apple system permission after initial device setup.
				localStorage.setItem("yonder.auto-connect:chat-person:dev_apple", "1");
				let finishPermission: ((allowed: boolean) => void) | undefined;
				let system = "undetermined";
				const authorized = new Set<string>();
				const actions: string[] = [];
				let nextCallback = 0;
				type NativeEvent = { event: string; id: number; payload: null };
				const callbacks = new Map<number, (event: NativeEvent) => void>();
				const focusListeners = new Set<number>();
				Object.assign(window, {
					appleConnectorFixture: {
						actions,
						resolvePermission: (allowed: boolean) => finishPermission?.(allowed),
						returnFromSettings() {
							system = "granted";
							for (const id of focusListeners) callbacks.get(id)?.({ event: "tauri://focus", id, payload: null });
						},
					},
					__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
					__TAURI_INTERNALS__: {
						metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
						transformCallback(callback: (event: NativeEvent) => void) {
							callbacks.set(++nextCallback, callback);
							return nextCallback;
						},
						unregisterCallback(id: number) {
							callbacks.delete(id);
						},
						invoke: async (
							command: string,
							args: {
								event?: string;
								handler?: number;
								eventId?: number;
								connections?: { id: string }[];
								grant?: { id: string };
								connectionId?: string;
							},
						) => {
							if (command === "plugin:event|listen" && args.handler !== undefined) {
								if (args.event === "tauri://focus") focusListeners.add(args.handler);
								return args.handler;
							}
							if (command === "plugin:event|unlisten" && args.eventId !== undefined)
								focusListeners.delete(args.eventId);
							if (command === "get_desktop_refresh_token") return "apple-connector-browser-fixture";
							if (!command.startsWith("plugin:yonder-apple-resources|")) return null;
							const action = command.split("|")[1];
							if (action === "statuses")
								return {
									"apple-calendar": "undetermined",
									"apple-photos": "undetermined",
									...(isMac ? { "apple-notes": "undetermined" } : {}),
									...Object.fromEntries(
										scopeIds.map((id) => [id, paired && !id.startsWith("apple-reminders") ? "undetermined" : system]),
									),
									"apple-voice-memos": "unsupported",
								};
							if (action === "request_permission") {
								actions.push(action);
								if (paired && system === "granted") return system;
								const granted = await new Promise<boolean>((resolve) => {
									finishPermission = resolve;
								});
								system = granted ? (isMac ? "granted" : "limited") : "denied";
								return system;
							}
							if (action === "open_settings" || action === "authorize" || action === "revoke" || action === "execute")
								actions.push(action);
							if (action === "authorize" && args.grant) authorized.add(args.grant.id);
							if (action === "revoke" && args.connectionId) authorized.delete(args.connectionId);
							if (action === "ready") return (args.connections ?? []).filter(({ id }) => authorized.has(id));
							if (action === "execute")
								return paired
									? { kind: "apple_reminders_list", reminders: [], more: false }
									: isMac
										? { kind: "apple_calendar_list", events: [], more: false }
										: { kind: "apple_photos_list", photos: [], more: false };
							return null;
						},
					},
				});
			},
			{ isMac, paired, scopeIds: paired ? pairedDefinitions.map(({ id }) => id) : connectorIds },
		);
		const actions = () =>
			page.evaluate(
				() => (window as unknown as { appleConnectorFixture: { actions: string[] } }).appleConnectorFixture.actions,
			);
		const permission = (allowed: boolean) =>
			page.evaluate(
				(value) =>
					(
						window as unknown as { appleConnectorFixture: { resolvePermission(allowed: boolean): void } }
					).appleConnectorFixture.resolvePermission(value),
				allowed,
			);
		await page.goto("/me/connectors");
		await page.locator("[data-connector-directory]").getByRole("button", { name: "设备应用权限", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
		const section = page.getByRole("region", { name: target.name });
		await expect(section.getByText("Apple 备忘录", { exact: true })).toHaveCount(isMac ? 1 : 0);
		if (paired) {
			for (const [, label] of mergedAppleCatalog) {
				await expect(section.getByRole("button", { name: `连接 · ${label}`, exact: true })).toHaveCount(1);
			}
			await expect(section.getByRole("button", { name: /修改 Apple|控制 Apple|处理 Apple/ })).toHaveCount(0);
			await page.screenshot({ path: info.outputPath("mac-apple-merged-connectors.png"), animations: "disabled" });
		}
		await section.getByRole("button", { name: `连接 · ${name}`, exact: true }).click();
		const dialog = page.getByRole("dialog", { name });
		const toggle = dialog.getByRole("switch", { name: new RegExp(target.name) });
		await expect(toggle).not.toBeChecked();
		await expect(dialog.getByRole("switch")).toHaveCount(1);
		await expect(dialog.getByRole("checkbox")).toHaveCount(0);
		expect(await actions()).toEqual([]);
		await page.screenshot({ path: info.outputPath(`${platform}-apple-sheet.png`), animations: "disabled" });

		await toggle.click();
		await expect.poll(actions).toEqual(["request_permission"]);
		await permission(false);
		await expect(dialog.getByRole("alert")).toContainText("请到系统设置允许 Yonder 访问后重试。");
		expect(created).toEqual([]);
		await dialog.getByRole("button", { name: "打开系统设置" }).click();
		await expect.poll(actions).toEqual(["request_permission", "open_settings"]);

		if (paired) {
			await page.evaluate(() => {
				(
					window as unknown as { appleConnectorFixture: { returnFromSettings(): void } }
				).appleConnectorFixture.returnFromSettings();
			});
			await expect(dialog.getByText("请到系统设置允许 Yonder 访问后重试。", { exact: true })).toHaveCount(0);
		} else {
			await toggle.click();
			await expect.poll(actions).toEqual(["request_permission", "open_settings", "request_permission"]);
			await permission(true);
		}
		await expect(toggle).toBeChecked();
		// The paired switch turns checked as soon as the first grant lands, while the second POST may
		// still be in flight, so read the created list the same way as the ready list below it.
		await expect.poll(() => [...created].sort()).toEqual([...connectorIds].sort());
		await expect.poll(() => ready).toEqual(paired ? ["con_apple", "con_apple_write"] : ["con_apple"]);
		await expect(dialog.getByRole("button", { name: "试试看" })).toBeVisible();
		await page.screenshot({ path: info.outputPath(`${platform}-apple-on.png`), animations: "disabled" });
		if (paired) {
			await page.setViewportSize({ width: 600, height: 770 });
			await expect(toggle).toBeChecked();
			await expect(dialog.getByRole("switch")).toHaveCount(1);
			await page.screenshot({ path: info.outputPath("mac-apple-reminders-narrow.png"), animations: "disabled" });
			await page.setViewportSize({ width: 1180, height: 770 });
		}
		const connectedLabel = isMac ? `已接入 · ${name}` : `仅所选照片 · ${name}`;
		await dialog.getByRole("button", { name: "关闭", exact: true }).click();
		await expect(section.getByRole("button", { name: connectedLabel, exact: true })).toBeVisible();

		const command: ConnectorCommand = {
			connectionId: instance.id,
			deviceId: instance.deviceId,
			connectorId: instance.connectorId,
			scope: instance.scope,
			capabilities: instance.capabilities,
			revision: instance.revision,
			id: "cmd_apple",
			operation: paired ? "apple_reminders_list" : isMac ? "apple_calendar_list" : "apple_photos_list",
			path: "",
			args: isMac && !paired ? { dateFrom: "2026-11-27", dateTo: "2026-11-27" } : {},
			expiresAt: new Date(Date.now() + 20_000).toISOString(),
		};
		await page.route("**/v1/connector-commands/cmd_apple/result", (route) => route.fulfill({ json: { ok: true } }));
		const result = page.waitForRequest("**/v1/connector-commands/cmd_apple/result");
		socket?.send(
			JSON.stringify({
				type: "connector.command",
				command,
				eventId: crypto.randomUUID(),
				at: new Date().toISOString(),
			}),
		);
		expect((await result).postDataJSON()).toMatchObject({ ok: true });

		await section.getByRole("button", { name: connectedLabel, exact: true }).click();
		await toggle.click();
		await expect(section.getByRole("button", { name: `连接 · ${name}`, exact: true })).toBeVisible();
		await expect.poll(actions).toContain("revoke");
		await expect.poll(() => [...removed].sort()).toEqual([...connectorIds].sort());
	});
}

test("Android contacts: denied, grant from settings, focus, connect once, revoke", async ({ page }, info) => {
	await isolateChat(page, { items: [] });
	await page.setViewportSize({ width: 390, height: 770 });
	await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
	const target = device("dev_android", "Pixel", "android", true);
	const connector = "android-contacts";
	const instance = { ...grant("con_android", connector, target), currentDevice: true };
	await page.route("**/v1/devices", (route) => route.fulfill({ json: { items: [target] } }));
	await page.route("**/v1/me/sessions", (route) =>
		route.fulfill({ json: { items: [{ id: "ses_android", current: true }] } }),
	);
	await page.route(
		(url) => url.pathname === "/v1/connectors/catalog",
		(route) =>
			route.fulfill({
				json: { items: [{ id: connector, name: "", description: "", kind: "device", platforms: ["android"] }] },
			}),
	);
	let creates = 0;
	let connected = false;
	await page.route(
		(url) => url.pathname === "/v1/connectors",
		(route) => {
			if (route.request().method() === "POST") {
				expect(route.request().postDataJSON()).toMatchObject({ connectorId: connector, deviceId: target.id });
				creates++;
				connected = true;
				return route.fulfill({ json: instance });
			}
			return route.fulfill({ json: { items: connected ? [instance] : [] } });
		},
	);
	await page.route("**/v1/connectors/con_android", (route) => {
		connected = false;
		return route.fulfill({ json: { ok: true } });
	});
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Linux; Android 14; Pixel)" });
		localStorage.setItem("dev.yonder.desktop.refresh-token", "android-fixture");
		localStorage.setItem("yonder.auto-connect:chat-person:dev_android", "1");
		let system = "undetermined";
		let authorized = false;
		const actions: string[] = [];
		Object.assign(window, {
			androidActions: actions,
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => 1,
				unregisterCallback() {},
				invoke: async (command: string, args: { connections?: { id: string }[] }) => {
					if (command === "get_desktop_refresh_token") return "android-fixture";
					if (!command.startsWith("plugin:yonder-android-resources|")) return null;
					const action = command.split("|")[1];
					if (action === "statuses") return { "android-contacts": system };
					if (action === "ready") return { connections: authorized ? args.connections : [] };
					actions.push(action);
					if (action === "prepare" && system !== "granted") throw new Error("permission_denied");
					if (action === "openSettings") system = "granted";
					if (action === "authorize") authorized = true;
					if (action === "revoke") authorized = false;
					return true;
				},
			},
		});
	});
	const actions = () => page.evaluate(() => (window as unknown as { androidActions: string[] }).androidActions);
	await page.goto("/me/connectors");
	await page.locator("[data-connector-directory]").getByRole("button", { name: "设备应用权限", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
	await page.getByRole("region", { name: "Pixel" }).getByRole("button", { name: "连接 · 通讯录" }).click();
	const dialog = page.getByRole("dialog", { name: "通讯录" });
	const toggle = dialog.getByRole("switch", { name: /Pixel/ });
	await page.screenshot({ path: info.outputPath("initial.png"), animations: "disabled" });
	await toggle.click();
	await expect(dialog.getByRole("alert")).toContainText("请到系统设置");
	expect(creates).toBe(0);
	await page.screenshot({ path: info.outputPath("denied.png"), animations: "disabled" });
	await dialog.getByRole("button", { name: "打开系统设置" }).click();
	await expect.poll(actions).toEqual(["prepare", "openSettings"]);
	await page.evaluate(() => {
		window.dispatchEvent(new Event("focus"));
		window.dispatchEvent(new Event("focus"));
	});
	await expect(toggle).toBeChecked();
	await expect.poll(actions).toEqual(["prepare", "openSettings", "prepare", "authorize"]);
	expect(creates).toBe(1);
	await page.screenshot({ path: info.outputPath("restored.png"), animations: "disabled" });
	await toggle.click();
	await expect(toggle).not.toBeChecked();
	await expect.poll(actions).toContain("revoke");
});

test("QQ Mail consent stays in settings and the web surface does not receive a code", async ({ page }, info) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" });
		localStorage.setItem("dev.yonder.desktop.refresh-token", "qq-review-fixture");
		const hooks = window as unknown as {
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => void };
			isTauri: boolean;
			__TAURI_INTERNALS__: {
				invoke: (name: string, args?: Record<string, unknown>) => Promise<unknown>;
				metadata: { currentWindow: { label: string }; currentWebview: { label: string } };
				transformCallback: () => number;
				unregisterCallback: () => void;
			};
			qqCalls: { name: string; args?: Record<string, unknown> }[];
		};
		hooks.qqCalls = [];
		hooks.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
		hooks.isTauri = true;
		hooks.__TAURI_INTERNALS__ = {
			invoke: async (name, args) => {
				if (name.startsWith("qq_mail_")) hooks.qqCalls.push({ name, args });
				if (name === "qq_mail_verify")
					return args?.address === "retry@example.test"
						? { status: "rejected" }
						: { status: "verified", recent: 10, matches: 2 };
				if (name === "get_desktop_refresh_token") return "qq-review-fixture";
				if (name === "plugin:yonder-device-info|installation_id") return "native-fixture";
				if (name === "plugin:yonder-device-info|system_name") return "MacBook Pro";
				return null;
			},
			metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
			transformCallback: () => 1,
			unregisterCallback: () => {},
		};
	});
	const candidateMac = { ...mac, current: true };
	await openConnectors(page, [browser, phone, candidateMac]);
	const card = page.getByRole("button", { name: /连接 · QQ 邮箱/ });
	if (process.env.QQ_MAIL_BASELINE_ONLY === "1") {
		await expect(page.getByRole("region", { name: candidateMac.name })).toBeVisible();
		await expect(card).toHaveCount(0);
		await page.screenshot({ path: info.outputPath("01-before-same-conditions.png") });
		return;
	}
	await expect(card).toBeVisible();
	await page.screenshot({ path: info.outputPath("02-after-connectors.png") });
	await card.click();
	const panel = page.getByRole("dialog", { name: "QQ 邮箱" });
	await expect(panel.getByText("不修改邮件、不发信，也不保存授权码。", { exact: true })).toBeVisible();
	await expect(panel.getByText("QQ 邮箱授权码", { exact: true })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("03-after-consent.png") });
	await panel.getByRole("button", { name: "继续", exact: true }).click();
	await expect(panel.getByText("QQ 邮箱授权码", { exact: true })).toBeVisible();
	await expect(panel.locator("input[type=password]")).toHaveCount(0);
	const calls = () => page.evaluate(() => (window as unknown as { qqCalls: unknown[] }).qqCalls);
	await expect.poll(calls).toContainEqual(expect.objectContaining({ name: "qq_mail_field_place" }));
	await panel.getByRole("button", { name: "取消" }).click();
	await expect(panel).toBeHidden();
	await expect(card).toBeFocused();
	await expect.poll(calls).toContainEqual(expect.objectContaining({ name: "qq_mail_field_clear" }));
	await card.click();
	await panel.getByRole("button", { name: "继续", exact: true }).click();
	await panel.getByRole("textbox", { name: "邮箱地址" }).fill("retry@example.test");
	await panel.getByRole("button", { name: "验证只读连接" }).click();
	await expect(panel.getByRole("alert")).toHaveText("请核对邮箱地址和授权码，再试一次。");
	await panel.getByRole("textbox", { name: "邮箱地址" }).fill("sample@example.test");
	await expect(panel.getByRole("textbox", { name: /搜索关键词/ })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("06-entry-clean.png") });
	await panel.getByRole("button", { name: "验证只读连接" }).click();
	await expect(panel.getByRole("status")).toHaveText("只读验证成功。");
	await expect(panel.getByText(/最近 10 封|命中 2 封/)).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("04-after-verified.png") });
	await expect
		.poll(calls)
		.toContainEqual({ name: "qq_mail_verify", args: { address: "sample@example.test", search: "" } });
	await panel.getByRole("button", { name: "完成" }).click();
	await expect(panel).toBeHidden();
});

test("one usable computer keeps the directory connected while each peer exposes its own grant", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const unavailable = device("busy", "未就绪的电脑", "windows");
	const empty = device("empty", "备用电脑", "macos");
	await openDirectory(
		page,
		[browser, mac, work, home, unavailable, empty],
		[
			grant("good", "local-files", mac),
			grant("legacy", "computer-control", work),
			grant("off", "local-files", home),
			{ ...grant("waiting", "local-files", unavailable), status: "offline" },
		],
	);
	await page.getByRole("searchbox", { name: "搜索连接器" }).fill("电脑文件");
	const files = page.getByRole("button", { name: "已连接 · 电脑文件" });
	await expect(files.getByText("电脑文件", { exact: true })).toBeVisible();
	await files.click();
	const dialog = page.getByRole("dialog", { name: "电脑文件" });
	const row = (name: string) => dialog.getByRole("button", { name: new RegExp(name) });
	await expect(row(mac.name)).toContainText("已连接");
	await expect(row(work.name)).toContainText("需补授权");
	await expect(row(unavailable.name)).toContainText("未就绪");
	await expect(row(empty.name)).toContainText("未连接");
	await dialog.getByText(/离线设备/).click();
	await expect(row(home.name)).toContainText("离线");
	await row(work.name).click();
	await expect(dialog.getByRole("switch", { name: /电脑文件/ })).toBeChecked();
	await expect(dialog.getByText("旧授权不完整，关闭后可重新开启。")).toBeVisible();
	await dialog.getByRole("button", { name: "切换设备" }).click();
	await row(mac.name).click();
	await expect(dialog.getByRole("switch", { name: /电脑文件.*仅可读取/ })).toBeChecked();
});

test("overview groups live apps by task and opens existing grants without changing them", async ({ page }, info) => {
	await page.setViewportSize({ width: 1180, height: 940 });
	await setupDirectory(page, [browser, mac], [grant("files", "local-files", mac)]);
	const full: ConnectorDefinition[] = [
		...catalog,
		...(
			[
				"apple-mail",
				"apple-contacts",
				"apple-calendar",
				"apple-reminders",
				"apple-notes",
				"apple-photos",
				"apple-music",
			] as const
		).map((id) => ({ id, name: id, kind: "device" as const, description: "", platforms: ["macos" as const] })),
		...(["android-location", "android-notifications", "android-usage"] as const).map((id) => ({
			id,
			name: id,
			kind: "device" as const,
			description: "",
			platforms: ["android" as const],
		})),
	];
	await page.route(
		(url) => url.pathname === "/v1/connectors/catalog",
		(r) => r.fulfill({ json: { items: full } }),
	);
	await page.goto("/me/connectors");
	const directory = page.locator("[data-connector-directory]");
	const row = (name: string) => directory.getByRole("button", { name: new RegExp(name) });
	for (const name of ["邮件与通讯", "日程与记录", "文件与照片", "生活服务", "资讯与影音", "通知与使用记录"])
		await expect(row(name)).toBeVisible();
	await expect(row("已连接 · 电脑文件")).toBeVisible();
	await expect(row("终端与开发")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("overview.png") });
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(row("文件与照片")).toBeVisible();
	await page.screenshot({ path: info.outputPath("mobile.png") });
	await row("文件与照片").click();
	await expect(row("Apple 相册")).toBeVisible();
	await expect(row("已连接 · 电脑文件")).toBeVisible();
	await row("已连接 · 电脑文件").click();
	await expect(page.getByRole("dialog", { name: "电脑文件" })).toBeVisible();
});
