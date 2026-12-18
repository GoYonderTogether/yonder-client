import { expect, type Page, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

async function prepareMacPermissions(page: Page) {
	await isolateChat(page);
	await page.setViewportSize({ width: 1180, height: 760 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.route("**/v1/devices", (route) =>
		route.fulfill({
			json: {
				items: [
					{ id: "current-mac", name: "MacBook", platform: "macos", status: "online", current: true },
					{ id: "other-mac", name: "Mac mini", platform: "macos", status: "offline", current: false },
				],
			},
		}),
	);
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
		const permissions = { microphone: "default", screenRecording: "off", accessibility: "off", diskAccess: "off" };
		let login = "disabled";
		let closeBehavior = "tray";
		// The native side, as the app persists it: the account that turned MCP on and whether it is
		// on for it. Kept in the page's own storage so it survives a reload, as the preference file
		// does in the real app.
		const readPreference = (): { account: string | null; enabled: boolean } => {
			try {
				return JSON.parse(sessionStorage.getItem("e2e-mcp") ?? "") as { account: string | null; enabled: boolean };
			} catch {
				return { account: null, enabled: false };
			}
		};
		const writePreference = (preference: { account: string | null; enabled: boolean }) =>
			sessionStorage.setItem("e2e-mcp", JSON.stringify(preference));
		let mcpUrl: string | null = null;
		let nextCallback = 0;
		type RuntimeEvent = { event: string; id: number; payload: null };
		const callbacks = new Map<number, (event: RuntimeEvent) => void>();
		const focusListeners = new Set<number>();
		const settingsOpened: unknown[] = [];
		const permissionCommands: string[] = [];
		const desktopRequests: unknown[] = [];
		Object.assign(window, {
			settingsOpened,
			permissionCommands,
			desktopRequests,
			focusListeners,
			returnFromSystemSettings(status: Partial<typeof permissions>) {
				Object.assign(permissions, status);
				for (const id of focusListeners) callbacks.get(id)?.({ event: "tauri://focus", id, payload: null });
			},
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: (callback: (event: RuntimeEvent) => void) => {
					callbacks.set(++nextCallback, callback);
					return nextCallback;
				},
				unregisterCallback(id: number) {
					callbacks.delete(id);
				},
				invoke: async (command: string, args: Record<string, unknown>) => {
					if (command.startsWith("plugin:yonder-mac-permissions|")) permissionCommands.push(command);
					switch (command) {
						case "plugin:event|listen": {
							const id = Number(args.handler);
							const target = args.target as { kind: string; label?: string };
							if (args.event === "tauri://focus" && target.kind === "Window" && target.label === "main")
								focusListeners.add(id);
							return id;
						}
						case "plugin:event|unlisten":
							focusListeners.delete(Number(args.eventId));
							break;
						case "get_desktop_refresh_token":
							return "isolated-mac-permissions";
						case "plugin:yonder-mac-permissions|permission_status":
							return { ...permissions };
						case "plugin:yonder-mac-permissions|permission_request":
							desktopRequests.push(args.kind);
							return "required";
						case "plugin:yonder-mac-permissions|open_settings":
							settingsOpened.push(args.permission);
							break;
						case "plugin:opener|open_url":
							settingsOpened.push(args.url);
							break;
						case "plugin:yonder-mac-permissions|request_microphone":
							permissions.microphone = "granted";
							return true;
						case "plugin:yonder-mac-permissions|login_item_status":
							return login;
						case "plugin:yonder-mac-permissions|set_login_item":
							login = args.enabled ? "enabled" : "disabled";
							return login;
						case "get_desktop_close_behavior":
							return closeBehavior;
						case "set_desktop_close_behavior":
							closeBehavior = String(args.behavior);
							break;
						case "desktop_bot_mcp_status":
							return mcpUrl;
						case "desktop_bot_mcp_set_account":
							writePreference({ account: String(args.account), enabled: readPreference().enabled });
							break;
						case "desktop_bot_mcp_wants_start": {
							const preference = readPreference();
							return preference.account !== null && preference.enabled;
						}
						case "desktop_bot_mcp_start": {
							mcpUrl = "http://127.0.0.1:45973/mcp";
							// The native side remembers the account that turned it on, as the real one does.
							const preference = readPreference();
							writePreference({ account: preference.account, enabled: preference.account !== null });
							return mcpUrl;
						}
						case "desktop_bot_mcp_forget": {
							const preference = readPreference();
							writePreference({ account: preference.account, enabled: false });
							mcpUrl = null;
							break;
						}
					}
					return null;
				},
			},
		});
	});
}

test("Mac first login reaches the app without requesting broad permissions", async ({ page }) => {
	await prepareMacPermissions(page);
	await page.goto("/me/devices");
	await expect(page.getByRole("button", { name: "系统授权" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "设置这台电脑" })).toHaveCount(0);
	expect(await page.evaluate(() => (window as unknown as { permissionCommands: string[] }).permissionCommands)).toEqual(
		[],
	);
});

test("Mac device management requests one permission at a time and refreshes on return", async ({ page }, info) => {
	await prepareMacPermissions(page);
	await page.goto("/me/devices");
	const manage = page.getByRole("button", { name: "系统授权" });
	await expect(manage).toHaveCount(1, { timeout: 20_000 });
	await manage.click();
	const modal = page.getByRole("dialog", { name: "系统授权" });
	const row = (name: RegExp) => modal.getByRole("group", { name });
	const microphone = row(/麦克风/);
	const recording = row(/录屏/);
	const accessibility = row(/辅助功能/);
	const disk = row(/完全磁盘访问/);
	await expect(modal.getByRole("group")).toHaveCount(4);
	await expect(disk.getByText("未开启", { exact: true })).toBeVisible();
	const requested = () => page.evaluate(() => (window as unknown as { desktopRequests: unknown[] }).desktopRequests);
	const opened = () => page.evaluate(() => (window as unknown as { settingsOpened: unknown[] }).settingsOpened);
	expect(await requested()).toEqual([]);
	await microphone.getByRole("button", { name: "开启权限" }).click();
	await expect(microphone.getByText("已开启", { exact: true })).toBeVisible();
	await expect(microphone.getByRole("button", { name: "打开设置" })).toBeEnabled();
	await page.screenshot({ path: info.outputPath("mac-permissions-dialog.png") });
	await recording.getByRole("button", { name: "开启权限" }).click();
	await expect.poll(requested).toEqual(["screen-recording"]);
	expect(await opened()).toEqual([]);
	await expect(recording.getByText("未开启", { exact: true })).toBeVisible();
	await recording.getByRole("button", { name: "开启权限" }).click();
	await expect.poll(opened).toEqual(["screenRecording"]);
	await accessibility.getByRole("button", { name: "开启权限" }).click();
	await expect.poll(requested).toEqual(["screen-recording", "accessibility"]);
	await disk.getByRole("button", { name: "开启权限" }).click();
	await expect
		.poll(opened)
		.toEqual(["screenRecording", "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"]);
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { focusListeners: Set<number> }).focusListeners.size))
		.toBe(1);
	const returned = (changes: Record<string, string>) =>
		page.evaluate((status) => {
			(
				window as unknown as { returnFromSystemSettings: (settings: Record<string, string>) => void }
			).returnFromSystemSettings(status);
		}, changes);
	await returned({});
	await expect(recording.getByText("未开启", { exact: true })).toBeVisible();
	await expect(accessibility.getByText("未开启", { exact: true })).toBeVisible();
	await expect(disk.getByText("未开启", { exact: true })).toBeVisible();
	await returned({ microphone: "denied", accessibility: "granted" });
	await expect(accessibility.getByText("已开启", { exact: true })).toBeVisible();
	await expect(recording.getByText("未开启", { exact: true })).toBeVisible();
	await expect(disk.getByText("未开启", { exact: true })).toBeVisible();
	await expect(modal.getByText("已开启", { exact: true })).toHaveCount(1);
	await returned({ microphone: "denied", screenRecording: "granted", accessibility: "granted", diskAccess: "granted" });
	await expect(microphone.getByRole("button", { name: "开启权限" })).toBeEnabled();
	await expect(disk.getByRole("button", { name: "打开设置" })).toBeEnabled();
	await expect(modal.getByText("已开启", { exact: true })).toHaveCount(3);
	await modal.getByRole("button", { name: "关闭" }).click();
	await expect(modal).toHaveCount(0);
	await page.setViewportSize({ width: 400, height: 700 });
	await manage.click();
	await expect(modal.getByRole("group")).toHaveCount(4);
	await expect(disk.getByRole("button", { name: "打开设置" })).toBeEnabled();
	await accessibility.getByRole("button", { name: "打开设置" }).scrollIntoViewIfNeeded();
	await page.screenshot({ path: info.outputPath("mac-permissions-narrow.png") });
});

test("local MCP remembers the account that turned it on and resumes on the next launch", async ({ page }, info) => {
	await prepareMacPermissions(page);
	await page.goto("/me/general");
	const toggle = page.getByRole("switch", { name: "本地 Bot MCP" });
	await expect(toggle).not.toBeChecked({ timeout: 20_000 });
	await toggle.scrollIntoViewIfNeeded();
	await toggle.click();
	await expect(toggle).toBeChecked();
	const copy = page.getByRole("button", { name: "复制 MCP 配置" });
	await expect(copy).toBeVisible();
	await copy.scrollIntoViewIfNeeded();
	await page.screenshot({ path: info.outputPath("local-mcp-enabled.png") });
	await page.reload();
	await expect(page.getByRole("switch", { name: "本地 Bot MCP" })).toBeChecked({ timeout: 20_000 });
	await page.getByRole("switch", { name: "本地 Bot MCP" }).click();
	await expect(page.getByRole("switch", { name: "本地 Bot MCP" })).not.toBeChecked();
	await page.reload();
	await expect(page.getByRole("switch", { name: "本地 Bot MCP" })).not.toBeChecked({ timeout: 20_000 });
});

test("Mac login startup is opt-in and can be turned off again", async ({ page }, info) => {
	await prepareMacPermissions(page);
	await page.goto("/me/general");
	const login = page.getByRole("switch", { name: "登录时启动" });
	const background = page.getByRole("switch", { name: /允许后台运行/ });
	await expect(login).not.toBeChecked({ timeout: 20_000 });
	await expect(background).toBeChecked();
	await background.scrollIntoViewIfNeeded();
	await page.screenshot({ path: info.outputPath("mac-permissions-general.png") });
	await login.click();
	await expect(login).toBeChecked();
	await login.click();
	await expect(login).not.toBeChecked();
	await background.click();
	await expect(background).not.toBeChecked();
});
