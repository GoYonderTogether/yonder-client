/**
 * Turning notifications on, per platform (docs/notifications.md 第二节).
 *
 * - iOS / Android shell: the native permission, then the APNs or FCM token.
 * - macOS / Windows shell: the native permission; the app presents its own banners.
 * - Browser: `Notification.requestPermission`, then a Web Push subscription.
 */
import type { PushTokenRegistration } from "@yonder/protocol";
import { isForeground } from "./foreground.ts";
import { isTauri } from "./keychain.ts";
import {
	isNativeMobileNotifications,
	nativeNotificationPermission,
	requestNativeNotificationPermission,
} from "./native-notifications.ts";
import { isMacDesktopShell } from "./platform.ts";
import {
	browserNotificationPermission,
	listenWebPushOpen,
	requestBrowserNotificationPermission,
	subscribeWebPush,
	unsubscribeWebPush,
	webPushSupported,
} from "./web-push.ts";

export type NotificationPermissionState = "granted" | "denied" | "default" | "unsupported";
export const NATIVE_NOTIFICATION_PERMISSION_CHANGED = "yonder:notification-permission-changed";

// Permission and server enrollment are separate. Never store the token in UI state.
type PushStatus = "pending" | "ready" | "unavailable";
let pushStatus: PushStatus = "pending";
const listeners = new Set<() => void>();
export function observePushStatus(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
export const readPushStatus = () => pushStatus;
export function setPushStatus(status: PushStatus) {
	if (pushStatus === status) return;
	pushStatus = status;
	for (const listener of listeners) listener();
}

let pendingNativeRequest: Promise<boolean> | undefined;
let checkedAfterSend = false;

function requestNativePermission(): Promise<boolean> {
	pendingNativeRequest ??= requestNativeNotificationPermission().finally(() => {
		pendingNativeRequest = undefined;
	});
	return pendingNativeRequest;
}

export function notificationSendCallback() {
	if (isMacDesktopShell() || isNativeMobileNotifications()) return requestNotificationsAfterSend;
}

/** Called after the server confirms a send or retry initiated in this window. */
export async function requestNotificationsAfterSend(): Promise<void> {
	if (checkedAfterSend || !isForeground()) return;
	checkedAfterSend = true;
	try {
		if ((await nativeNotificationPermission()) !== "default") return;
		if (!isForeground()) {
			checkedAfterSend = false;
			return;
		}
		await requestNativePermission();
		window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED));
	} catch {
		checkedAfterSend = false;
	}
}

/** What the settings screen shows for this installation. */
export async function notificationPermissionState(): Promise<NotificationPermissionState> {
	if (isTauri()) return nativeNotificationPermission();
	if (!webPushSupported()) return "unsupported";
	return browserNotificationPermission();
}

export interface NotificationEnableResult {
	state: NotificationPermissionState;
	/** What to register with the server; null when this platform needs no token (desktop) or failed. */
	registration: PushTokenRegistration | null;
}

/**
 * Ask for permission and produce the registration the server needs. Must be called from a direct
 * gesture on browsers: the permission prompt is refused otherwise.
 */
export async function enableNotifications(publicKey: () => Promise<string | null>): Promise<NotificationEnableResult> {
	if (isTauri()) {
		const granted = await requestNativePermission();
		if (!granted) return { state: await notificationPermissionState(), registration: null };
		// NativePushRegistration owns token reads and retries once the installation is bound.
		return { state: "granted", registration: null };
	}
	const permission = await requestBrowserNotificationPermission();
	if (permission !== "granted") return { state: permission, registration: null };
	const key = await publicKey().catch(() => null);
	if (!key) return { state: "granted", registration: null };
	const registration = await subscribeWebPush(key).catch(() => null);
	return { state: "granted", registration };
}

/** Turning notifications off: drop the browser's subscription; the server row goes with it. */
export async function disableNotifications(): Promise<void> {
	if (!isTauri()) await unsubscribeWebPush();
}

/** A tap on a pushed notification opens the conversation it names. */
export function listenWebPushNotificationOpen(onOpen: (conversationId: string) => void): () => void {
	return isTauri() ? () => {} : listenWebPushOpen(onOpen);
}
