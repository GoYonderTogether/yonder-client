// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { showDesktopNotification } from "./native-notifications.ts";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args: unknown) => true));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./keychain.ts", () => ({ isTauri: () => true }));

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

test.each(["小卓 · 🔎 调研报告", "小卓 · 调研报告"])(
	"desktop keeps task title %s without forwarding portrait data",
	async (title) => {
		const fetch = vi.fn();
		vi.stubGlobal("fetch", fetch);
		const source = {
			...notification,
			title,
			itemId: "task",
			recipientMemberId: "owner",
			avatarUrl: "https://example.invalid/portrait.png",
		};
		await showDesktopNotification(source);
		expect(invoke).toHaveBeenCalledExactlyOnceWith("plugin:yonder-notifications|show_desktop", {
			title,
			body: "Message",
			sound: false,
			target: {
				notificationId: "notice",
				conversationId: "chat",
				messageId: "message",
				itemId: "task",
				recipientMemberId: "owner",
			},
		});
		expect(fetch).not.toHaveBeenCalled();
	},
);

test("a private message alert still opens the originating conversation", async () => {
	await showDesktopNotification(notification);
	expect(invoke).toHaveBeenCalledExactlyOnceWith(
		"plugin:yonder-notifications|show_desktop",
		expect.objectContaining({ target: { notificationId: "notice", conversationId: "chat", messageId: "message" } }),
	);
});
