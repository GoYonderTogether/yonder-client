/**
 * Turning notifications on, per platform (docs/notifications.md 第二节).
 *
 * - iOS / Android shell: the native permission, then the APNs or FCM token.
 * - macOS / Windows shell: the native permission; the app presents its own banners.
 * - Browser: `Notification.requestPermission`, then a Web Push subscription.
 */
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
	unsubscribeWebPush,
	webPushSupported,
} from "./web-push.ts";

export type NotificationPermissionState = Awaited<ReturnType<typeof nativeNotificationPermission>>;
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
export const NOTIFICATION_PREVIEW_ELIGIBLE = "yonder:notification-preview-eligible";
const checkedAfterSend = new Set<string>();

function requestNativePermission(): Promise<boolean> {
	pendingNativeRequest ??= requestNativeNotificationPermission().finally(() => {
		pendingNativeRequest = undefined;
	});
	return pendingNativeRequest;
}

export function notificationSendCallback(personId: string | undefined) {
	if (personId && !checkedAfterSend.has(personId)) return () => requestNotificationsAfterSend(personId);
}

/** Called after the server confirms a send or retry initiated in this window. */
export async function requestNotificationsAfterSend(personId: string): Promise<void> {
	if (checkedAfterSend.has(personId) || !isForeground()) return;
	checkedAfterSend.add(personId);
	try {
		const permission = await (isTauri() ? nativeNotificationPermission() : notificationPermissionState());
		let granted = permission === "granted";
		if (!isForeground()) {
			checkedAfterSend.delete(personId);
			return;
		}
		if (permission === "default" && (isMacDesktopShell() || isNativeMobileNotifications())) {
			granted = await requestNativePermission();
			window.dispatchEvent(new Event(NATIVE_NOTIFICATION_PERMISSION_CHANGED));
		}
		if (!granted) return;
		if (!isForeground()) checkedAfterSend.delete(personId);
		else window.dispatchEvent(new CustomEvent(NOTIFICATION_PREVIEW_ELIGIBLE, { detail: personId }));
	} catch {
		checkedAfterSend.delete(personId);
	}
}

/** What the settings screen shows for this installation. */
export async function notificationPermissionState(): Promise<NotificationPermissionState> {
	if (isTauri()) return nativeNotificationPermission();
	if (!webPushSupported()) return "unsupported";
	return browserNotificationPermission();
}

/** Ask on the user gesture. Only the registration mounted after device binding may enroll. */
export async function enableNotifications(): Promise<NotificationPermissionState> {
	if (!isTauri()) return requestBrowserNotificationPermission();
	return (await requestNativePermission()) ? "granted" : notificationPermissionState();
}

/** Turning notifications off: drop the browser's subscription; the server row goes with it. */
export async function disableNotifications(): Promise<void> {
	if (!isTauri()) await unsubscribeWebPush();
}

/** A tap on a pushed notification opens the conversation it names. */
export function listenWebPushNotificationOpen(onOpen: (conversationId: string) => void): () => void {
	return isTauri() ? () => {} : listenWebPushOpen(onOpen);
}
