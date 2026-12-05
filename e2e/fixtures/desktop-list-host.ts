import type { Page } from "@playwright/test";

/** Preserve coverage of the existing native message-list UI, not the new browser workspace. */
export async function simulateDesktopListHost(page: Page) {
	await page.addInitScript(() => {
		if (/iPhone|iPad|Android/i.test(navigator.userAgent) || "__TAURI_INTERNALS__" in window) return;
		let callback = 0;
		Object.assign(window, {
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => ++callback,
				unregisterCallback() {},
				invoke: async (command: string) => (command === "get_desktop_refresh_token" ? "native-list-test" : null),
			},
		});
	});
}
