import { expect, type Page, test, type WebSocketRoute } from "@playwright/test";
import type { ClientEvent } from "@yonder/protocol";
import { isolateChat } from "./chat-fixture.ts";

const platforms = [
	{ platform: "macos", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" },
	{ platform: "windows", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
	{ platform: "android", userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9)" },
	{ platform: "ios", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" },
];

async function nativeHost(page: Page, userAgent: string) {
	await page.addInitScript((agent) => {
		Object.defineProperty(navigator, "userAgent", { value: agent });
		localStorage.setItem("dev.yonder.desktop.refresh-token", "fixture-token");
		let callback = 0;
		Object.assign(window, {
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => ++callback,
				unregisterCallback() {},
				invoke: async (command: string) => {
					if (command === "get_desktop_refresh_token") return "fixture-token";
					if (command === "get_desktop_close_behavior") return "tray";
					if (command === "plugin:yonder-mac-permissions|login_item_status") return "disabled";
					return null;
				},
			},
		});
	}, userAgent);
}

const switchName = "开发者设备诊断";

for (const { platform, userAgent } of platforms) {
	test(`${platform} developer opt-in enables its own device diagnostics and survives reload`, async ({
		page,
	}, info) => {
		const mobile = platform === "android" || platform === "ios";
		await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1180, height: 760 });
		await isolateChat(page, { items: [] });
		await nativeHost(page, userAgent);
		await page.route("**/v1/device-diagnostics/access", (route) => route.fulfill({ json: { enabled: true } }));
		const frames: ClientEvent[] = [];
		let peer: WebSocketRoute | undefined;
		await page.routeWebSocket("**/v1/realtime*", (socket) => {
			peer = socket;
			socket.onMessage((message) => {
				const frame = JSON.parse(String(message)) as ClientEvent;
				frames.push(frame);
				if (frame.type === "ping") socket.send(JSON.stringify({ type: "pong" }));
			});
		});
		await page.goto("/me/general");
		const toggle = page.getByRole("switch", { name: new RegExp(switchName) });
		await expect(toggle).not.toBeChecked();
		const readiness = () => frames.filter((frame) => frame.type === "device_diagnostics.ready").at(-1)?.enabled;
		await expect.poll(readiness).toBe(false);
		if (!mobile) await expect(page.getByRole("switch", { name: /本地 Bot MCP/ })).not.toBeChecked();

		await toggle.click();
		await expect(toggle).toBeChecked();
		await expect.poll(readiness).toBe(true);
		await toggle.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
		await page.screenshot({ path: info.outputPath(`${platform}-diagnostics-on.png`) });

		frames.length = 0;
		await page.reload();
		await expect(toggle).toBeChecked();
		await expect.poll(readiness).toBe(true);
		if (mobile) {
			for (const state of ["hidden", "visible"]) {
				await page.evaluate((visibilityState) => {
					Object.defineProperty(document, "visibilityState", { configurable: true, value: visibilityState });
					document.dispatchEvent(new Event("visibilitychange"));
				}, state);
				await expect.poll(readiness).toBe(state === "visible");
			}
		}
		const at = new Date().toISOString();
		peer?.send(
			JSON.stringify({
				type: "device_diagnostics.request",
				action: "status",
				requestId: "status-1",
				eventId: "status-1",
				expiresAt: Date.now() + 15_000,
				at,
			}),
		);
		await expect
			.poll(() => frames.find((frame) => frame.type === "device_diagnostics.result"))
			.toMatchObject({
				type: "device_diagnostics.result",
				requestId: "status-1",
				ok: true,
				result: { platform },
			});
		await toggle.click();
		await expect(toggle).not.toBeChecked();
		await expect.poll(readiness).toBe(false);
	});
}

test("the opt-in is hidden from a regular native account and from web", async ({ page, browser }) => {
	await isolateChat(page, { items: [] });
	await nativeHost(page, platforms[0].userAgent);
	const access = page.waitForResponse("**/v1/device-diagnostics/access");
	await page.route("**/v1/device-diagnostics/access", (route) => route.fulfill({ json: { enabled: false } }));
	await page.goto("/me/general");
	await access;
	const toggle = (target: Page) => target.getByRole("switch", { name: new RegExp(switchName) });
	await expect(toggle(page)).toHaveCount(0);

	const web = await browser.newPage();
	try {
		await isolateChat(web, { items: [] });
		await web.route("**/v1/device-diagnostics/access", (route) => route.fulfill({ json: { enabled: true } }));
		await web.goto("/me/general");
		await expect(web.getByRole("heading", { name: "通用", exact: true })).toBeVisible();
		await expect(toggle(web)).toHaveCount(0);
	} finally {
		await web.close();
	}
});
