import classicPortrait from "../features/shared/bot-portraits/classic.9cc9461519bfa928.png?inline";
import { isTauri } from "./keychain.ts";
import { isMacDesktopShell } from "./platform.ts";

export interface NativeNotificationTarget {
	notificationId: string;
	conversationId: string;
	messageId: string;
	itemId?: string;
	recipientMemberId?: string;
}

export interface NativePushRegistration {
	provider: "apns" | "fcm";
	token: string;
	environment?: "sandbox" | "production";
}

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
	return isTauri() ? command("permission_status") : "default";
}

export async function openNativeNotificationSettings(): Promise<boolean> {
	return isTauri() && (await command<boolean>("open_settings"));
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

// A notification must never cause a network request. The recipient has already opted in to
// previews. For a custom portrait, use an image the WebView has finished displaying.
function cachedPortrait(url?: string, classic?: boolean): string | undefined {
	const prefix = "data:image/png;base64,";
	if (classic && classicPortrait.startsWith(prefix)) return classicPortrait.slice(prefix.length);
	if (!url) return;
	try {
		const source = new URL(url, location.href).href;
		const image = Array.from(document.images).find((entry) => entry.complete && entry.currentSrc === source);
		if (!image) return;
		const side = Math.min(image.naturalWidth, image.naturalHeight);
		if (!side) return;
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 96;
		const context = canvas.getContext("2d");
		if (!context) return;
		context.drawImage(
			image,
			(image.naturalWidth - side) / 2,
			(image.naturalHeight - side) / 2,
			side,
			side,
			0,
			0,
			96,
			96,
		);
		const png = canvas.toDataURL("image/png");
		if (png.startsWith(prefix)) return png.slice(prefix.length);
	} catch {
		// A cross-origin portrait can be visible but unreadable by canvas.
	}
}

export async function showDesktopNotification({
	title,
	body,
	sound,
	avatarUrl,
	defaultBotAvatar,
	...target
}: NativeNotificationTarget & {
	title: string;
	body: string;
	sound: boolean;
	avatarUrl?: string | undefined;
	defaultBotAvatar?: boolean | undefined;
}): Promise<boolean> {
	if (!isTauri() || isNativeMobileNotifications()) return false;
	const avatarPng = isMacDesktopShell() ? cachedPortrait(avatarUrl, defaultBotAvatar) : undefined;
	return command("show_desktop", { title, body, target: avatarPng ? { ...target, avatarPng } : target, sound });
}

/** Remove the conversation on desktop systems that support notification withdrawal. */
export async function dismissDesktopNotification(conversationId: string): Promise<void> {
	if (!isTauri() || isNativeMobileNotifications()) return;
	await command("dismiss_desktop", { conversationId });
}
