import type {
	NativeNotificationBot,
	NativeNotificationPayload,
	NativeNotificationTarget,
	NativePushRegistration,
} from "@yonder/protocol";
import { isTauri } from "./keychain.ts";
import { isMacDesktopShell } from "./platform.ts";

export type { NativeNotificationBot, NativeNotificationPayload, NativeNotificationTarget, NativePushRegistration };

const plugin = "yonder-notifications";
const isAndroid = () => typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

export function isNativeIosNotifications(): boolean {
	return (
		isTauri() &&
		(/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
			(/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
	);
}

export function isNativeMobileNotifications(): boolean {
	return isNativeIosNotifications() || (isTauri() && isAndroid());
}

async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<T>(`plugin:${plugin}|${name}`, args);
}

export async function requestNativeNotificationPermission(): Promise<boolean> {
	return isTauri() && (await command<boolean>("request_permission"));
}

export async function nativeNotificationPermission(): Promise<
	"granted" | "denied" | "default" | "unknown" | "unsupported"
> {
	if (!isTauri()) return "default";
	const status = await command<"granted" | "denied" | "default" | "unknown" | "unsupported" | "quiet">(
		"permission_status",
	);
	return status === "quiet" ? "granted" : status;
}

/** This describes the system settings only, never whether a particular banner appeared. */
export async function macNotificationAlertsEnabled(): Promise<boolean | undefined> {
	if (!isMacDesktopShell() || isNativeMobileNotifications()) return;
	const status = await command<string>("permission_status").catch(() => undefined);
	if (status === "quiet") return false;
	if (status === "granted") return true;
}

export async function openNativeNotificationSettings(): Promise<boolean> {
	return isTauri() && (await command<boolean>("open_settings"));
}

/** Sync the iOS home-screen icon badge with the real unread count so dropped silent pushes cannot leave it stuck. */
export async function setNativeIosBadgeCount(count: number): Promise<void> {
	if (!isNativeIosNotifications()) return;
	const clamped = Math.max(0, Math.floor(count));
	await command("set_badge_count", { count: clamped }).catch(() => undefined);
}

/** Tell native mobile which conversation is actively displayed in the foreground so pushes can stay quiet. */
export async function setNativeActiveConversation(conversationId: string | null): Promise<void> {
	if (!isNativeMobileNotifications()) return;
	await command("set_active_conversation", { conversationId }).catch(() => undefined);
}

export async function nativePushRegistration(): Promise<NativePushRegistration | null> {
	return isNativeMobileNotifications() ? command("push_registration") : null;
}

async function listen<T>(event: string, callback: (payload: T) => void): Promise<() => void> {
	if (isAndroid()) {
		const { Channel, invoke } = await import("@tauri-apps/api/core");
		const handler = new Channel(callback);
		await invoke(`plugin:${plugin}|registerListener`, { event, handler });
		return () =>
			void invoke(`plugin:${plugin}|removeListener`, { event, channelId: handler.id }).catch(() => undefined);
	}
	const { listen: listenEvent } = await import("@tauri-apps/api/event");
	return listenEvent<T>(`yonder-notification-${event}`, ({ payload }) => callback(payload));
}

export async function listenNativeNotificationOpen(
	callback: (target: NativeNotificationTarget) => void,
): Promise<() => void> {
	if (!isTauri()) return () => undefined;
	let active = true;
	async function takeOpen() {
		const target = await command<NativeNotificationTarget | null>("take_open");
		if (active && target) callback(target);
	}
	const unlisten = await listen("open", () => void takeOpen().catch(() => undefined));
	void takeOpen().catch(() => undefined);
	return () => {
		active = false;
		unlisten();
	};
}

export async function listenNativePushRegistration(
	callback: (registration: NativePushRegistration) => void,
): Promise<() => void> {
	return isNativeMobileNotifications() ? listen("token", callback) : () => undefined;
}

export async function showDesktopNotification({
	title,
	body,
	sound,
	bot,
	notificationId,
	conversationId,
	messageId,
	itemId,
	recipientMemberId,
}: NativeNotificationTarget & {
	title: string;
	body: string;
	sound: boolean;
	bot?: { senderId: string; avatarUrl?: string | undefined };
}): Promise<boolean> {
	if (!isTauri() || isNativeMobileNotifications()) return false;
	// Only navigation identifiers belong in the system's click payload.
	const target = { notificationId, conversationId, messageId, itemId, recipientMemberId };
	try {
		return await command<boolean>("show_desktop", {
			title,
			body,
			target,
			sound,
			...(bot ? { bot } : {}),
		});
	} catch {
		// Background callers have no error surface. Keep the local diagnostic free of message and account data.
		console.warn("Yonder desktop notification request failed");
		throw new Error("notification_delivery_failed");
	}
}

/** Remove the conversation on desktop systems that support notification withdrawal. */
export async function dismissDesktopNotification(conversationId: string): Promise<void> {
	if (!isTauri() || isNativeMobileNotifications()) return;
	await command("dismiss_desktop", { conversationId });
}
