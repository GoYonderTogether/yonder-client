// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { AppNoticeProvider } from "../features/shared/notice.tsx";
import {
	NATIVE_NOTIFICATION_PERMISSION_CHANGED,
	NOTIFICATION_PREVIEW_ELIGIBLE,
	requestNotificationsAfterSend,
	setPushStatus,
} from "../lib/notification-permission.ts";
import { NotificationPreviewOffer } from "./notification-preview-offer.tsx";
import { NotificationSettings } from "./notification-settings.tsx";

const native = vi.hoisted(() => ({
	ios: true,
	preferencesFailed: false,
	refetchPreferences: vi.fn(),
	requestTest: vi.fn(async () => ({ ok: true })),
	show: vi.fn(async () => true),
	alerts: vi.fn(async () => true),
	mac: false,
	permission: "default" as NotificationPermission | "unsupported" | "unknown",
	preferences: undefined as { content: "full" | "hidden"; version: number; configured?: boolean } | undefined,
	save: vi.fn(),
	request: vi.fn(async () => false),
	openSettings: vi.fn(async () => true),
	openMacSettings: vi.fn(async (_permission: string) => undefined),
	unregister: vi.fn(),
	soundAvailable: false,
	stored: new Map<string, string>(),
}));

vi.mock("@yonder/ui-data", () => ({
	useData: () => ({
		client: { request: native.requestTest },
		api: { unregisterPushToken: native.unregister },
		storage: {
			get: (key: string) => native.stored.get(key) ?? null,
			set: (key: string, value: string) => void native.stored.set(key, value),
			remove: (key: string) => void native.stored.delete(key),
			clear: () => native.stored.clear(),
		},
	}),
	usePerson: () => ({ id: "member" }),
	useConversations: () => ({ data: { items: [] } }),
	useNotificationPreferences: () => ({
		data: native.preferences,
		isError: native.preferencesFailed,
		refetch: native.refetchPreferences,
	}),
	useUpdateNotificationPreferences: () => ({ mutate: native.save }),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../lib/message-sound.ts", async (original) => ({
	...(await original<typeof import("../lib/message-sound.ts")>()),
	messageSoundAvailable: () => native.soundAvailable,
}));
vi.mock("../lib/keychain.ts", () => ({ isTauri: () => true }));
vi.mock("../lib/mac-permissions.ts", () => ({ openMacPermissionSettings: native.openMacSettings }));
vi.mock("../lib/platform.ts", () => ({ isDesktopExperience: () => false, isMacDesktopShell: () => native.mac }));
vi.mock("../lib/native-notifications.ts", () => ({
	isNativeIosNotifications: () => native.ios,
	isNativeMobileNotifications: () => native.ios,
	nativeNotificationPermission: async () => native.permission,
	openNativeNotificationSettings: native.openSettings,
	showDesktopNotification: native.show,
	macNotificationAlertsEnabled: native.alerts,
	requestNativeNotificationPermission: native.request,
}));

beforeEach(() => {
	vi.clearAllMocks();
	setPushStatus("ready");
	native.ios = true;
	native.preferencesFailed = false;
	native.refetchPreferences.mockImplementation(async () => ({ isSuccess: true, data: native.preferences }));
	native.mac = false;
	native.permission = "default";
	native.preferences = undefined;
	native.soundAvailable = false;
	native.stored.clear();
});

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
	expect(screen.queryByRole("radio", { name: /notifications\.preview\.full/ })).toBeNull();
	native.preferences = { content: "full", version: 1 };
	view.rerender(<NotificationSettings />);
	expect(screen.getByRole("radio", { name: /notifications\.preview\.full/ })).toBeDefined();
	// A phone has no sound of its own to configure.
	expect(screen.queryByRole("switch", { name: /^notifications\.sound(?!Description)/ })).toBeNull();
	await act(async () => fireEvent.click(settings));
	expect(native.openSettings).toHaveBeenCalledTimes(2);
	expect(native.unregister).not.toHaveBeenCalled();
});

test("macOS asks directly, uses the system's answer and recovers in System Settings", async () => {
	native.ios = false;
	native.mac = true;
	native.request.mockImplementationOnce(async () => {
		native.permission = "granted";
		return true;
	});
	render(<NotificationSettings />);
	const enable = screen.getByRole<HTMLButtonElement>("button", { name: /^notifications\.start/ });
	await waitFor(() => expect(enable.disabled).toBe(false));
	expect(native.request).not.toHaveBeenCalled();
	await act(async () => fireEvent.click(enable));
	expect(native.request).toHaveBeenCalledTimes(1);
	expect(screen.getByText("notifications.on")).toBeDefined();
	expect(screen.queryByRole("switch", { name: /notifications\.enable/ })).toBeNull();
	expect(screen.queryByRole("button", { name: /^notifications\.systemSettings/ })).toBeNull();

	native.permission = "denied";
	await act(async () => window.dispatchEvent(new Event("focus")));
	expect(screen.getByText("notifications.systemDisabled")).toBeDefined();
	const settings = screen.getByRole("button", { name: /^notifications\.systemSettings/ });
	await act(async () => fireEvent.click(settings));
	expect(native.openMacSettings).toHaveBeenCalledWith("notifications");
	expect(native.request).toHaveBeenCalledTimes(1);
	expect(native.unregister).not.toHaveBeenCalled();

	native.permission = "granted";
	await act(async () => window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED)));
	expect(screen.getByText("notifications.on")).toBeDefined();
});

test("a computer offers the sound switch and keeps the choice on this device", async () => {
	native.ios = false;
	native.mac = true;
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

test("the phone requests a real device push test and reports a failed attempt", async () => {
	native.permission = "granted";
	native.requestTest.mockRejectedValueOnce(new Error("no registration"));
	render(<NotificationSettings />);
	fireEvent.click(await screen.findByRole("button", { name: /notifications.test/ }));
	expect(await screen.findByText("notifications.testFailed")).toBeDefined();
	expect(native.requestTest).toHaveBeenCalledExactlyOnceWith("/v1/devices/push-test", { method: "POST" });
	expect(native.show).not.toHaveBeenCalled();
});
test("the desktop check invokes the native system alert, not a synthetic chat event", async () => {
	native.permission = "granted";
	native.ios = false;
	native.mac = true;
	render(<NotificationSettings />);
	fireEvent.click(await screen.findByRole("button", { name: /notifications.test/ }));
	expect(await screen.findByText("notifications.testDesktopSent")).toBeDefined();
	expect(native.show).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ notificationId: "notification-test", conversationId: "", recipientMemberId: "member" }),
	);
	expect(native.requestTest).not.toHaveBeenCalled();
});

test("preview choices remain reversible even when OS notification permission is off", async () => {
	native.permission = "denied";
	native.preferences = { content: "hidden", configured: false, version: 1 };
	const view = render(<NotificationSettings />);
	await act(async () => {});
	expect(screen.getByText("messages.newMessage")).toBeDefined();
	expect(screen.getByRole<HTMLInputElement>("radio", { name: "notifications.preview.inside" }).checked).toBe(true);
	fireEvent.click(screen.getByRole("radio", { name: "notifications.preview.hidden" }));
	expect(native.save).toHaveBeenLastCalledWith({ content: "hidden", version: 1 });
	native.preferences = { content: "hidden", configured: true, version: 2 };
	view.rerender(<NotificationSettings />);
	fireEvent.click(screen.getByRole("radio", { name: "notifications.preview.full" }));
	expect(native.save).toHaveBeenLastCalledWith({ content: "full", version: 2 });
	native.preferences = { content: "full", configured: true, version: 3 };
	view.rerender(<NotificationSettings />);
	expect(screen.getByText("notifications.sampleSender")).toBeDefined();
	expect(screen.getByText("notifications.sampleMessage")).toBeDefined();
	fireEvent.click(screen.getByRole("radio", { name: "notifications.preview.inside" }));
	expect(native.save).toHaveBeenLastCalledWith({ content: "hidden", version: 3, configured: false });
});

test.each(["unknown", "denied"] as const)(
	"Windows %s status opens system settings without claiming success",
	async (status) => {
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0");
		try {
			native.ios = false;
			native.permission = status;
			render(<NotificationSettings />);
			const open = await screen.findByRole("button", { name: /^notifications.systemSettings/ });
			expect(screen.queryByText("notifications.on")).toBeNull();
			expect(!!screen.queryByText("notifications.test")).toBe(status === "unknown");
			await act(async () => fireEvent.click(open));
			expect(native.openSettings).toHaveBeenCalledOnce();
			expect(native.openMacSettings).not.toHaveBeenCalled();
			native.permission = "granted";
			await act(async () => window.dispatchEvent(new Event("focus")));
			expect(screen.getByText("notifications.on")).toBeDefined();
		} finally {
			vi.restoreAllMocks();
		}
	},
);

test("a phone with permission but no token retries registration before offering a test", async () => {
	native.permission = "granted";
	setPushStatus("unavailable");
	render(<NotificationSettings />);
	const retry = await screen.findByRole("button", { name: /notifications.retry/ });
	expect(screen.queryByText("notifications.test")).toBeNull();
	const sync = vi.fn();
	window.addEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, sync, { once: true });
	await act(async () => fireEvent.click(retry));
	expect(sync).toHaveBeenCalledOnce();
	await act(async () => setPushStatus("ready"));
	expect(screen.getByText("notifications.test")).toBeDefined();
});

test("a phone without a push provider cannot request notifications", async () => {
	native.permission = "unsupported";
	render(<NotificationSettings />);
	expect(await screen.findByText("notifications.mobileUnsupported")).toBeDefined();
	expect(screen.getByRole<HTMLInputElement>("switch", { name: /notifications.enable/ }).disabled).toBe(true);
	expect(screen.queryByText("notifications.test")).toBeNull();
	expect(native.request).not.toHaveBeenCalled();
});

test("a Mac with banners turned off offers the system shortcut after submission", async () => {
	native.permission = "granted";
	native.ios = false;
	native.mac = true;
	native.alerts.mockResolvedValueOnce(false);
	render(<NotificationSettings />);
	fireEvent.click(await screen.findByRole("button", { name: /notifications.test/ }));
	expect(await screen.findByText("notifications.testQuiet")).toBeDefined();
	await act(async () => fireEvent.click(screen.getByText("notifications.systemSettings")));
	expect(native.openMacSettings).toHaveBeenCalledWith("notifications");
});

function offer(personId: string) {
	return (
		<AppNoticeProvider scope={personId}>
			<NotificationPreviewOffer key={personId} personId={personId} />
		</AppNoticeProvider>
	);
}

test("an authorized send offers previews once for an unconfigured account and never opts in silently", async () => {
	native.permission = "granted";
	native.preferences = { content: "hidden", configured: false, version: 4 };
	const view = render(offer("a"));
	expect(screen.queryByText("notifications.offerTitle")).toBeNull();
	await act(async () => requestNotificationsAfterSend("a"));
	expect(screen.getByText("notifications.offerDetail")).toBeDefined();
	fireEvent.click(screen.getByText("notifications.keep"));
	expect(native.save).not.toHaveBeenCalled();
	act(() => {
		window.dispatchEvent(new CustomEvent(NOTIFICATION_PREVIEW_ELIGIBLE, { detail: "a" }));
	});
	expect(screen.queryByText("notifications.offerTitle")).toBeNull();
	view.rerender(offer("b"));
	await act(async () => requestNotificationsAfterSend("b"));
	fireEvent.click(screen.getByText("notifications.show"));
	expect(native.save).toHaveBeenCalledWith({ version: 4, content: "full" }, expect.anything());
	view.rerender(offer("c"));
	expect(screen.queryByText("notifications.offerTitle")).toBeNull();
});

test("prior choices, stale accounts and denied permission do not trigger the offer", async () => {
	native.permission = "granted";
	native.preferences = { content: "hidden", configured: true, version: 5 };
	const view = render(offer("d"));
	await act(async () => requestNotificationsAfterSend("d"));
	expect(screen.queryByText("notifications.offerTitle")).toBeNull();
	native.preferences = { content: "hidden", configured: false, version: 2 };
	view.rerender(offer("e"));
	await act(async () => requestNotificationsAfterSend("old"));
	native.permission = "denied";
	await act(async () => requestNotificationsAfterSend("e"));
	expect(screen.queryByText("notifications.offerTitle")).toBeNull();
});

test("retrying a failed preference fetch does not request OS permission", async () => {
	native.preferencesFailed = true;
	render(<NotificationSettings />);
	fireEvent.click(await screen.findByRole("button", { name: "app.retry" }));
	expect(native.refetchPreferences).toHaveBeenCalledOnce();
	expect(native.request).not.toHaveBeenCalled();
});
