import { expect, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

test("the desktop MCP setting supports enabling, copying and disabling across desktop widths", async ({
	page,
}, info) => {
	await isolateChat(page, { items: [] });
	await page.setViewportSize({ width: 1180, height: 760 });
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
		let url: string | null = null;
		let callback = 0;
		const commands: string[] = [];
		Object.assign(window, {
			desktopBotMcpCommands: commands,
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => ++callback,
				unregisterCallback() {},
				invoke: async (command: string) => {
					if (command === "get_desktop_refresh_token") return "desktop-mcp-browser-fixture";
					if (command === "get_desktop_close_behavior") return "tray";
					if (command === "plugin:yonder-mac-permissions|login_item_status") return "disabled";
					if (!command.startsWith("desktop_bot_mcp_")) return null;
					commands.push(command);
					if (command === "desktop_bot_mcp_start") url = "http://127.0.0.1:45973/mcp";
					if (command === "desktop_bot_mcp_stop" || command === "desktop_bot_mcp_forget") url = null;
					return url;
				},
			},
		});
	});
	await page.goto("/me/general");
	const toggle = page.getByRole("switch", { name: /本地 Bot MCP/ });
	await expect(toggle).toBeEnabled();
	await expect(toggle).not.toBeChecked();
	await toggle.click();
	await expect(toggle).toBeChecked();
	const copy = page.getByRole("button", { name: /复制 MCP 配置/ });
	await expect(copy).toContainText("http://127.0.0.1:45973/mcp");
	await copy.click();
	const copied = page.getByRole("button", { name: /已复制 MCP 配置/ });
	await expect(copied).toBeVisible();
	await copied.scrollIntoViewIfNeeded();
	await page.screenshot({ path: info.outputPath("desktop-enabled.png"), animations: "disabled" });

	await page.setViewportSize({ width: 680, height: 760 });
	await expect(toggle).toBeChecked();
	await copied.scrollIntoViewIfNeeded();
	await page.screenshot({ path: info.outputPath("desktop-narrow.png"), animations: "disabled" });
	await toggle.click();
	await expect(toggle).not.toBeChecked();
	await expect(copy).toHaveCount(0);
	const commands = await page.evaluate(
		() => (window as unknown as { desktopBotMcpCommands: string[] }).desktopBotMcpCommands,
	);
	expect(commands.filter((command) => command === "desktop_bot_mcp_start")).toHaveLength(1);
	expect(commands).toContain("desktop_bot_mcp_copy");
	expect(commands.filter((command) => command === "desktop_bot_mcp_forget")).toHaveLength(1);
});

test("web settings omit the desktop-only MCP control", async ({ page }) => {
	await isolateChat(page, { items: [] });
	await page.goto("/me/general");
	await expect(page.getByRole("heading", { name: "通用", exact: true })).toBeVisible();
	await expect(page.getByRole("switch", { name: /本地 Bot MCP/ })).toHaveCount(0);
});
