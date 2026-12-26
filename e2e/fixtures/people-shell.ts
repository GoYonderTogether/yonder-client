import type { Page } from "@playwright/test";

// Chromium executes the actual shell UI. All native calls and account data stay in the fixture.
export async function peopleShell(page: Page) {
	await page.addInitScript(() => {
		let callback = 0;
		Object.assign(window, {
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => ++callback,
				unregisterCallback() {},
				invoke: async (command: string, args?: { action?: string }) => {
					if (command === "get_desktop_refresh_token" || command === "plugin:yonder-ios-keychain|get_refresh_token")
						return "isolated-shell";
					if (command === "preview_account" && args?.action === "refresh")
						return {
							status: 200,
							body: { previewAllowed: true, accessToken: "isolated-chat-ui", refreshToken: "isolated-shell" },
						};
					return null;
				},
			},
		});
	});
}
