// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readPushStatus } from "../lib/notification-permission.ts";
import { hasWebPushSubscription } from "../lib/web-push.ts";
import { NotificationSettings } from "./notification-settings.tsx";
import { WebPushRegistration } from "./web-push-registration.tsx";

const data = vi.hoisted(() => ({
	api: {
		pushKey: vi.fn<() => Promise<{ publicKey: string | null }>>(),
		registerPushToken: vi.fn(),
		unregisterPushToken: vi.fn(),
	},
	client: { request: vi.fn(async () => ({ ok: true })) },
	realtime: { subscribe: () => () => {} },
	storage: { get: () => null },
}));
vi.mock("@yonder/ui-data", () => ({
	useData: () => data,
	usePerson: () => ({ id: "test" }),
	useConversations: () => ({ data: { items: [] } }),
	useNotificationPreferences: () => ({}),
	useUpdateNotificationPreferences: () => ({}),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const subscription = {
	endpoint: "https://web.push.apple.com/sample",
	toJSON: () => ({ keys: { p256dh: "test", auth: "test" } }),
	unsubscribe: vi.fn(async () => true),
};
const registration = { pushManager: { getSubscription: vi.fn(async () => subscription) } };
const permission = { permission: "granted", requestPermission: vi.fn() };
beforeEach(() => {
	vi.clearAllMocks();
	localStorage.clear();
	permission.permission = "granted";
	data.api.pushKey.mockResolvedValue({ publicKey: "AQID" });
	vi.stubGlobal("isSecureContext", true);
	vi.stubGlobal("PushManager", {});
	vi.stubGlobal("Notification", permission);
	vi.stubGlobal("navigator", {
		userAgent: "Chrome",
		serviceWorker: {
			controller: {},
			register: async () => registration,
			getRegistration: async () => registration,
			ready: Promise.resolve(registration),
		},
	});
});
afterEach(() => {
	vi.unstubAllGlobals();
	localStorage.clear();
});

const mount = () =>
	render(
		<>
			<WebPushRegistration />
			<NotificationSettings />
		</>,
	);

test.each(["missingKey", "rejectedSubscription", "rejectedUpload"])(
	"Web Push %s is not enabled until enrollment succeeds",
	async (failure) => {
		if (failure === "missingKey") data.api.pushKey.mockResolvedValueOnce({ publicKey: null });
		if (failure === "rejectedSubscription")
			registration.pushManager.getSubscription.mockRejectedValueOnce(new Error("not available"));
		if (failure === "rejectedUpload") data.api.registerPushToken.mockRejectedValueOnce(new Error("offline"));
		mount();
		const retry = await screen.findByRole("button", { name: /notifications.retry/ });
		expect(screen.queryByText("notifications.test")).toBeNull();
		expect(readPushStatus()).toBe("unavailable");
		expect(await hasWebPushSubscription()).toBe(false);
		await act(async () => fireEvent.click(retry));
		expect(await hasWebPushSubscription()).toBe(true);
		expect(screen.getByRole<HTMLInputElement>("switch", { name: /notifications.enable/ }).checked).toBe(true);
		await act(async () => fireEvent.click(screen.getByRole("button", { name: /notifications.test/ })));
		expect(data.client.request).toHaveBeenCalledExactlyOnceWith("/v1/devices/push-test", { method: "POST" });
		expect(screen.getByText("notifications.testSent")).toBeDefined();
		await act(async () => fireEvent.click(screen.getByRole("switch", { name: /notifications.enable/ })));
		expect(data.api.unregisterPushToken).toHaveBeenCalledOnce();
		expect(subscription.unsubscribe).toHaveBeenCalledOnce();
		expect(await hasWebPushSubscription()).toBe(false);
		expect(screen.getByRole<HTMLInputElement>("switch", { name: /notifications.enable/ }).checked).toBe(false);
	},
);

test("revocation during an upload removes the stale token instead of reporting success", async () => {
	let finish: () => void = () => {};
	const pending = new Promise<void>((resolve) => {
		finish = resolve;
	});
	data.api.registerPushToken.mockReturnValueOnce(pending);
	mount();
	await act(async () => {});
	expect(data.api.registerPushToken).toHaveBeenCalledOnce();
	permission.permission = "denied";
	await act(async () => {
		window.dispatchEvent(new Event("focus"));
		finish();
	});
	expect(data.api.unregisterPushToken).toHaveBeenCalledOnce();
	expect(await hasWebPushSubscription()).toBe(false);
	expect(screen.getByRole<HTMLInputElement>("switch", { name: /notifications.enable/ }).disabled).toBe(true);
});

test("iOS browser directs the user to the Home Screen without a permission prompt", async () => {
	vi.stubGlobal("navigator", { userAgent: "iPhone", standalone: false });
	mount();
	expect(await screen.findByText("notifications.iosInstall")).toBeDefined();
	expect(screen.getByRole<HTMLInputElement>("switch", { name: /notifications.enable/ }).disabled).toBe(true);
	expect(permission.requestPermission).not.toHaveBeenCalled();
});

test("one browser gesture requests permission and registers exactly once", async () => {
	permission.permission = "default";
	permission.requestPermission.mockImplementationOnce(async () => {
		permission.permission = "granted";
		return "granted";
	});
	mount();
	await act(async () => {});
	expect(data.api.pushKey).not.toHaveBeenCalled();
	await act(async () => fireEvent.click(screen.getByRole("switch", { name: /notifications.enable/ })));
	expect(permission.requestPermission).toHaveBeenCalledOnce();
	expect(data.api.registerPushToken).toHaveBeenCalledOnce();
	expect(readPushStatus()).toBe("ready");
});

test("focus bursts and an opt-out while submitting produce one upload then one removal, even if hidden", async () => {
	let finish: () => void = () => {};
	data.api.registerPushToken.mockReturnValueOnce(
		new Promise<void>((resolve) => {
			finish = resolve;
		}),
	);
	mount();
	await act(async () => {});
	await act(async () => {
		for (let i = 0; i < 4; i++) window.dispatchEvent(new Event("focus"));
	});
	expect(data.api.registerPushToken).toHaveBeenCalledOnce();
	await act(async () => fireEvent.click(screen.getByRole("button", { name: /notifications.stop/ })));
	expect(data.api.unregisterPushToken).not.toHaveBeenCalled();
	const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
	try {
		await act(async () => finish());
		expect(data.api.unregisterPushToken).toHaveBeenCalledOnce();
		expect(await hasWebPushSubscription()).toBe(false);
		expect(screen.getByRole<HTMLInputElement>("switch", { name: /notifications.enable/ }).checked).toBe(false);
	} finally {
		visibility.mockRestore();
	}
});
