// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { NotificationSettings } from "./notification-settings.tsx";

const native = vi.hoisted(() => ({
	permission: "default" as NotificationPermission,
	preferences: undefined as { content: "full"; version: number } | undefined,
	request: vi.fn(async () => false),
	openSettings: vi.fn(async () => true),
	unregister: vi.fn(),
	soundAvailable: false,
	stored: new Map<string, string>(),
}));

vi.mock("@yonder/ui-data", () => ({
	useData: () => ({
		api: { unregisterPushToken: native.unregister },
		storage: {
			get: (key: string) => native.stored.get(key) ?? null,
			set: (key: string, value: string) => void native.stored.set(key, value),
			remove: (key: string) => void native.stored.delete(key),
			clear: () => native.stored.clear(),
		},
	}),
	usePerson: () => ({ id: "member" }),
	useNotificationPreferences: () => ({ data: native.preferences }),
	useUpdateNotificationPreferences: () => ({}),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../lib/message-sound.ts", async (original) => ({
	...(await original<typeof import("../lib/message-sound.ts")>()),
	messageSoundAvailable: () => native.soundAvailable,
}));
vi.mock("../lib/keychain.ts", () => ({ isTauri: () => true }));
vi.mock("../lib/native-notifications.ts", () => ({
	isNativeIosNotifications: () => true,
	isNativeMobileNotifications: () => true,
	nativeNotificationPermission: async () => native.permission,
	openIosNotificationSettings: native.openSettings,
	requestNativeNotificationPermission: native.request,
}));

test("iOS requests once and uses Settings for later permission changes", async () => {
	native.request.mockImplementationOnce(async () => {
		native.permission = "denied";
		return false;
	});

	const view = render(<NotificationSettings />);
	const toggle = screen.getByRole<HTMLInputElement>("switch", { name: /notifications\.enable/ });
	await waitFor(() => expect(toggle.disabled).toBe(false));
	fireEvent.click(toggle);
	const settings = await screen.findByRole("button", { name: /messages\.openNotificationSettings/ });
	expect(native.request).toHaveBeenCalledTimes(1);
	await act(async () => fireEvent.click(settings));
	expect(native.openSettings).toHaveBeenCalledTimes(1);

	native.permission = "granted";
	await act(async () => window.dispatchEvent(new Event("focus")));
	expect(screen.getByText("notifications.allowed")).toBeDefined();
	expect(screen.queryByRole("switch", { name: /notifications\.showContent/ })).toBeNull();
	native.preferences = { content: "full", version: 1 };
	view.rerender(<NotificationSettings />);
	expect(screen.getByRole("switch", { name: /notifications\.showContent/ })).toBeDefined();
	// A phone has no sound of its own to configure.
	expect(screen.queryByRole("switch", { name: /^notifications\.sound(?!Description)/ })).toBeNull();
	await act(async () => fireEvent.click(settings));
	expect(native.openSettings).toHaveBeenCalledTimes(2);
	expect(native.unregister).not.toHaveBeenCalled();
});

test("a computer offers the sound switch and keeps the choice on this device", async () => {
	native.permission = "granted";
	native.soundAvailable = true;
	native.stored.clear();
	render(<NotificationSettings />);
	await act(async () => window.dispatchEvent(new Event("focus")));
	const sound = await screen.findByRole<HTMLInputElement>("switch", { name: /^notifications\.sound(?!Description)/ });
	expect(sound.checked).toBe(true);
	await act(async () => fireEvent.click(sound));
	expect(native.stored.get("notification-sound")).toBe("off");
	expect(sound.checked).toBe(false);
	await act(async () => fireEvent.click(sound));
	expect(native.stored.has("notification-sound")).toBe(false);
});
