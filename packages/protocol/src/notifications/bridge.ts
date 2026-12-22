/**
 * Canonical cross-layer notification bridge contract shared across Web (`native-notifications.ts`),
 * Desktop Rust (`apps/desktop/src-tauri/src/notifications.rs`), and Cloud (`push-transport.ts`).
 */

export interface NativeNotificationTarget {
	notificationId: string;
	conversationId: string;
	messageId: string;
	itemId?: string;
	recipientMemberId?: string;
}

export interface NativeNotificationBot {
	senderId: string;
	avatarUrl?: string;
}

export interface NativeNotificationPayload {
	title: string;
	body: string;
	target: NativeNotificationTarget;
	sound: boolean;
	bot?: NativeNotificationBot;
}

export interface NativePushRegistration {
	provider: "apns" | "fcm";
	token: string;
	environment?: "sandbox" | "production";
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
	return value === undefined || typeof value === "string";
}

/** Runtime validator for the canonical native notification bridge payload. */
export function isNativeNotificationPayload(value: unknown): value is NativeNotificationPayload {
	if (!value || typeof value !== "object") return false;
	const v = value as Record<string, unknown>;
	if (typeof v.title !== "string" || typeof v.body !== "string" || typeof v.sound !== "boolean") {
		return false;
	}
	if (!v.target || typeof v.target !== "object") return false;
	const t = v.target as Record<string, unknown>;
	if (
		!isNonEmptyString(t.notificationId) ||
		!isNonEmptyString(t.conversationId) ||
		!isNonEmptyString(t.messageId) ||
		!isOptionalString(t.itemId) ||
		!isOptionalString(t.recipientMemberId)
	) {
		return false;
	}
	if (v.bot !== undefined) {
		if (!v.bot || typeof v.bot !== "object") return false;
		const b = v.bot as Record<string, unknown>;
		if (!isNonEmptyString(b.senderId) || !isOptionalString(b.avatarUrl)) return false;
	}
	return true;
}
