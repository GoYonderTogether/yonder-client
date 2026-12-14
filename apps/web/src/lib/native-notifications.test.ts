// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { showDesktopNotification } from "./native-notifications.ts";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args: unknown) => true));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./keychain.ts", () => ({ isTauri: () => true }));
vi.mock("./platform.ts", () => ({ isMacDesktopShell: () => true }));

const notification = {
	title: "Yonder",
	body: "Message",
	notificationId: "notice",
	conversationId: "chat",
	messageId: "message",
	sound: false,
};
afterEach(() => {
	vi.clearAllMocks();
	vi.unstubAllGlobals();
});

test("only an explicit default Bot receives the bundled portrait", async () => {
	await showDesktopNotification({ ...notification, defaultBotAvatar: true });
	expect(invoke).toHaveBeenCalledWith(
		"plugin:yonder-notifications|show_desktop",
		expect.objectContaining({
			target: expect.objectContaining({ avatarPng: expect.stringMatching(/^iVBORw0KGgo/) }),
		}),
	);
});

test("private or unavailable images never cause network requests or leak a URL into the tap target", async () => {
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	for (const avatarUrl of [undefined, "https://example.invalid/portrait.png"]) {
		await showDesktopNotification({ ...notification, avatarUrl });
		expect(invoke).toHaveBeenLastCalledWith(
			"plugin:yonder-notifications|show_desktop",
			expect.objectContaining({
				target: { notificationId: "notice", conversationId: "chat", messageId: "message" },
			}),
		);
	}
	expect(fetch).not.toHaveBeenCalled();
});
