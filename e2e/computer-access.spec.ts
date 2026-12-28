import { expect, test } from "@playwright/test";
import type { ConnectorDefinition, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { isolateChat } from "./chat-fixture.ts";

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

const mac = device("mac", "MacBook Pro", "macos");
const work = device("work", "工作室的桌面电脑", "windows");

test("computer access only changes the selected device and permission", async ({ page }, info) => {
	await page.setViewportSize({ width: 1180, height: 770 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, { items: [] });
	const target = { ...mac, current: true };
	await page.route(
		(url) => url.pathname === "/v1/connectors/catalog",
		(route) => route.fulfill({ json: { items: catalog } }),
	);
	await page.route("**/v1/devices", (route) => route.fulfill({ json: { items: [target, work] } }));
	await page.route("**/v1/me/sessions", (route) =>
		route.fulfill({ json: { items: [{ id: "ses_local", current: true }] } }),
	);
	const grants: ConnectorInstance[] = [];
	await page.route(
		(url) => url.pathname === "/v1/connectors",
		(route) => {
			if (route.request().method() === "POST") {
				const input = route.request().postDataJSON();
				const write = grants.length === 1;
				expect(input).toEqual({
					deviceId: target.id,
					connectorId: write ? "computer-control" : "local-files",
					name: target.name,
					scope: "device",
					capabilities: { fileTools: write, terminal: false, desktop: false, browser: false },
				});
				const grant: ConnectorInstance = {
					...input,
					id: write ? "con_write" : "con_read",
					deviceName: target.name,
					currentDevice: true,
					revision: 1,
					status: "online",
					createdAt: new Date().toISOString(),
				};
				grants.push(grant);
				return route.fulfill({ json: grant });
			}
			return route.fulfill({ json: { items: grants } });
		},
	);
	await page.route("**/v1/connectors/con_*", (route) => {
		expect(route.request().method()).toBe("DELETE");
		expect(route.request().url().split("/").at(-1)).toEqual(grants.pop()?.id);
		return route.fulfill({ json: { ok: true } });
	});
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
		localStorage.setItem("dev.yonder.desktop.refresh-token", "computer-access-browser-fixture");
		// This test isolates manual permission changes after first-time setup.
		localStorage.setItem("yonder.auto-connect:chat-person:mac", "1");

		const fileCalls: string[] = [];
		Object.assign(window, {
			fileCalls,
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => 1,
				unregisterCallback() {},
				invoke: async (command: string) => {
					if (command === "get_desktop_refresh_token") return "computer-access-browser-fixture";
					if (command === "local_files_ready") return [];
					if (command === "local_files_authorize" || command === "local_files_revoke") fileCalls.push(command);
					return null;
				},
			},
		});
	});
	await page.goto("/me/connectors");
	await page.locator("[data-connector-directory]").getByRole("button", { name: "设备应用权限", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/connectors\/devices$/);

	const panel = page.getByRole("region", { name: target.name });
	const remote = page.getByRole("region", { name: work.name });
	await expect(panel.getByRole("switch")).toHaveCount(4);
	await expect(panel.getByRole("radiogroup")).toHaveCount(0);
	const files = panel.getByRole("switch", { name: /电脑文件/ });
	const other = remote.getByRole("switch", { name: /电脑文件/ });
	await expect(other).toBeDisabled();
	await expect(files).not.toBeChecked();
	await files.click();
	const fileCalls = () => page.evaluate(() => Reflect.get(window, "fileCalls") as string[]);
	await expect.poll(fileCalls).toEqual(["local_files_authorize", "local_files_authorize"]);
	await expect(files).toBeChecked();
	await expect(other).not.toBeChecked();
	await page.screenshot({ path: info.outputPath("computer-permissions-mac.png"), animations: "disabled" });
	await files.click();
	await expect
		.poll(fileCalls)
		.toEqual(["local_files_authorize", "local_files_authorize", "local_files_revoke", "local_files_revoke"]);
	await expect(files).not.toBeChecked();
});

test("the terminal is its own switch: a full warning, no master sweep, and a capability-only change", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1180, height: 770 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, { items: [] });
	const target = { ...mac, current: true };
	await page.route(
		(url) => url.pathname === "/v1/connectors/catalog",
		(route) => route.fulfill({ json: { items: catalog } }),
	);
	await page.route("**/v1/devices", (route) => route.fulfill({ json: { items: [target] } }));
	await page.route("**/v1/me/sessions", (route) =>
		route.fulfill({ json: { items: [{ id: "ses_local", current: true }] } }),
	);
	// The device already granted both file capabilities; `terminal` starts off.
	const write: ConnectorInstance = {
		id: "con_write",
		connectorId: "computer-control",
		deviceId: target.id,
		deviceName: target.name,
		name: target.name,
		scope: "device",
		capabilities: { fileTools: true, terminal: false, browser: false },
		revision: 1,
		status: "online",
		currentDevice: true,
		createdAt: "2026-11-28T00:00:00Z",
	};
	const read: ConnectorInstance = {
		...write,
		id: "con_read",
		connectorId: "local-files",
		capabilities: { fileTools: false, terminal: false, browser: false },
	};
	let items = [read, write];
	const patches: unknown[] = [];
	await page.route(
		(url) => url.pathname === "/v1/connectors",
		(route) => route.fulfill({ json: { items } }),
	);
	await page.route("**/v1/connectors/con_write", async (route) => {
		expect(route.request().method()).toBe("PATCH");
		const body = route.request().postDataJSON();
		patches.push(body);
		items = items.map((item) =>
			item.id === "con_write" ? { ...item, revision: item.revision + 1, capabilities: body.capabilities } : item,
		);
		return route.fulfill({ json: items.find((item) => item.id === "con_write") });
	});
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
		localStorage.setItem("dev.yonder.desktop.refresh-token", "terminal-browser-fixture");
		const fileCalls: string[] = [];
		Object.assign(window, {
			fileCalls,
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => 1,
				unregisterCallback() {},
				invoke: async (command: string) => {
					if (command === "get_desktop_refresh_token") return "terminal-browser-fixture";
					if (command === "local_files_ready") return [];
					if (command === "local_files_authorize" || command === "local_files_revoke") fileCalls.push(command);
					return null;
				},
			},
		});
	});
	await page.goto("/me/connectors");
	await page.locator("[data-connector-directory]").getByRole("button", { name: "设备应用权限", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
	const panel = page.getByRole("region", { name: target.name });
	const terminal = panel.getByRole("switch", { name: "终端" });
	await expect(terminal).not.toBeChecked();
	await expect(panel.getByText("以你的系统账号运行任意命令，包括删除文件和联网。")).toBeVisible();
	await page.screenshot({ path: info.outputPath("terminal-member-off.png"), animations: "disabled" });
	await terminal.click();
	await expect
		.poll(() => patches)
		.toEqual([
			{ expectedRevision: 1, capabilities: { fileTools: true, terminal: true, browser: false, desktop: false } },
		]);
	await expect(terminal).toBeChecked();
	// A capability change on the same connection: no new grant, no revocation.
	await expect
		.poll(() => page.evaluate(() => Reflect.get(window, "fileCalls") as string[]))
		.toEqual(["local_files_authorize"]);
	await page.screenshot({ path: info.outputPath("terminal-member-on.png"), animations: "disabled" });
	await terminal.click();
	await expect
		.poll(() => patches)
		.toEqual([
			{ expectedRevision: 1, capabilities: { fileTools: true, terminal: true, browser: false, desktop: false } },
			{ expectedRevision: 2, capabilities: { fileTools: true, terminal: false, browser: false, desktop: false } },
		]);
	await expect(terminal).not.toBeChecked();
});
