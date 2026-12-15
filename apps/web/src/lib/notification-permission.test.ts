// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";

const native = vi.hoisted(() => ({
	foreground: vi.fn(() => true),
	status: vi.fn<() => Promise<"default" | "granted" | "denied">>(),
	request: vi.fn<() => Promise<boolean>>(),
}));

vi.mock("./foreground.ts", () => ({ isForeground: native.foreground }));
vi.mock("./platform.ts", () => ({ isMacDesktopShell: () => true }));
vi.mock("./keychain.ts", () => ({ isTauri: () => true }));
vi.mock("./native-notifications.ts", () => ({
	isNativeMobileNotifications: () => false,
	nativeNotificationPermission: native.status,
	requestNativeNotificationPermission: native.request,
}));

beforeEach(() => {
	vi.resetModules();
	native.foreground.mockReset().mockReturnValue(true);
	native.status.mockReset().mockResolvedValue("default");
	native.request.mockReset().mockResolvedValue(true);
});

test("the first successful foreground send and manual settings share a single macOS request", async () => {
	let allow: (value: boolean) => void = () => {};
	native.request.mockImplementation(() => new Promise((resolve) => (allow = resolve)));
	const { enableNotifications, NATIVE_NOTIFICATION_PERMISSION_CHANGED, requestNotificationsAfterSend } = await import(
		"./notification-permission.ts"
	);
	const changed = vi.fn();
	window.addEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, changed, { once: true });
	const first = requestNotificationsAfterSend("member");
	const second = requestNotificationsAfterSend("member");
	const manual = enableNotifications();
	await vi.waitFor(() => expect(native.request).toHaveBeenCalledOnce());
	allow(true);
	await Promise.all([first, second]);
	await expect(manual).resolves.toBe("granted");
	await requestNotificationsAfterSend("member");
	expect(native.request).toHaveBeenCalledOnce();
	expect(changed).toHaveBeenCalledOnce();
});

test.each(["granted", "denied"] as const)("a Mac whose decision is %s never asks after send", async (status) => {
	native.status.mockResolvedValue(status);
	const { requestNotificationsAfterSend } = await import("./notification-permission.ts");
	await requestNotificationsAfterSend("member");
	await requestNotificationsAfterSend("member");
	expect(native.status).toHaveBeenCalledOnce();
	expect(native.request).not.toHaveBeenCalled();
});

test("a send whose permission check finishes in the background leaves the next foreground send eligible", async () => {
	native.foreground.mockReturnValueOnce(true).mockReturnValueOnce(false);
	const { requestNotificationsAfterSend } = await import("./notification-permission.ts");
	await requestNotificationsAfterSend("member");
	expect(native.request).not.toHaveBeenCalled();
	await requestNotificationsAfterSend("member");
	expect(native.request).toHaveBeenCalledOnce();
});
