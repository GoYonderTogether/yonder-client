// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
	macNotificationAlertsEnabled,
	nativeNotificationPermission,
	setNativeActiveConversation,
	showDesktopNotification,
} from "./native-notifications.ts";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args: unknown): Promise<boolean | string> => true));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./platform.ts", () => ({ isMacDesktopShell: () => true }));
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

test("a quiet Mac can still receive notifications without banners", async () => {
	invoke.mockResolvedValueOnce("quiet").mockResolvedValueOnce("quiet");
	expect(await nativeNotificationPermission()).toBe("granted");
	expect(await macNotificationAlertsEnabled()).toBe(false);
	expect(await showDesktopNotification(notification)).toBe(true);
});

test("the Mac alert check distinguishes allowed settings from unknown without requesting permission", async () => {
	invoke.mockResolvedValueOnce("granted").mockResolvedValueOnce("denied").mockRejectedValueOnce(new Error());
	expect(await macNotificationAlertsEnabled()).toBe(true);
	expect(await macNotificationAlertsEnabled()).toBeUndefined();
	expect(await macNotificationAlertsEnabled()).toBeUndefined();
	expect(invoke.mock.calls.every(([name]) => name === "plugin:yonder-notifications|permission_status")).toBe(true);
});

test("a rejected desktop command leaves a local diagnostic without leaking its payload", async () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	try {
		invoke.mockRejectedValueOnce(new Error("private message"));
		await expect(showDesktopNotification(notification)).rejects.toThrow("notification_delivery_failed");
		expect(warn).toHaveBeenCalledExactlyOnceWith("Yonder desktop notification request failed");
	} finally {
		warn.mockRestore();
	}
});

test("the Mac Bot profile stays separate from the system tap payload", async () => {
	const bot = { senderId: "bot-1", avatarUrl: "https://yonderbot.net/files/avatars/acc_test/1234567890abcdef.png" };
	await showDesktopNotification({ ...notification, bot });
	expect(invoke).toHaveBeenCalledExactlyOnceWith(
		"plugin:yonder-notifications|show_desktop",
		expect.objectContaining({
			bot,
			target: { notificationId: "notice", conversationId: "chat", messageId: "message" },
		}),
	);
});

test("active conversation sync skips desktop and forwards conversationId on native mobile", async () => {
	await setNativeActiveConversation("cnv_1");
	expect(invoke).not.toHaveBeenCalled();
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
	try {
		await setNativeActiveConversation("cnv_1");
		expect(invoke).toHaveBeenCalledExactlyOnceWith("plugin:yonder-notifications|set_active_conversation", {
			conversationId: "cnv_1",
		});
		invoke.mockRejectedValueOnce(new Error("unsupported"));
		await expect(setNativeActiveConversation(null)).resolves.toBeUndefined();
	} finally {
		vi.restoreAllMocks();
	}
});
