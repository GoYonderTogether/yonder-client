import type { ConnectorId, DeviceSummary } from "@yonder/protocol";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";

export type ConnectorPermissionStatus = NonNullable<ReturnType<NonNullable<LocalFilesAdapter["permissionStatus"]>>>;

/** Connectors that expose an OS settings deep-link when system permission is missing. */
export function hasPermissionSettings(id?: ConnectorId): boolean {
	return Boolean(
		(id?.startsWith("apple-") && id !== "apple-files") ||
			(id?.startsWith("android-") && id !== "android-files" && id !== "android-clock"),
	);
}

/** Connectors that require OS consent before enabling on this device. */
export function requiresOsPrepare(id: string): id is ConnectorId {
	return id.startsWith("apple-") || id.startsWith("android-");
}

/** Whether an offline grant on this device is blocked on OS settings rather than transient sync. */
export function needsSettingsWhenOffline(id: ConnectorId, status?: ConnectorPermissionStatus): boolean {
	if (!hasPermissionSettings(id)) return false;
	return (id.startsWith("android-") && status === "undetermined") || status === "denied" || status === "restricted";
}

/** Whether a user-initiated picker cancellation should be swallowed silently. */
export function shouldSwallowCancel(target: ConnectorId | undefined, failure: unknown): boolean {
	return (
		(target === "apple-files" || target === "android-files" || target === "apple-voice-memos") &&
		failure instanceof Error &&
		failure.message === "cancelled"
	);
}

/** Write scopes that cannot be granted when their paired read scope only received limited OS access. */
export function limitedReadSkippedWrite(readId: string, status?: string): ConnectorId | undefined {
	return readId === "apple-contacts" && status === "limited" ? "apple-contacts-write" : undefined;
}

/** Whether a permission state permanently blocks bulk auto-selection in DeviceAccess. */
export function isBlockedPermissionStatus(status?: ConnectorPermissionStatus): boolean {
	return status === "denied" || status === "restricted" || status === "unavailable" || status === "unsupported";
}

/** Canonical i18n error key for a native connector failure. */
export function nativePermissionErrorKey(failure: unknown): string {
	switch (failure instanceof Error ? failure.message : "") {
		case "permission_denied":
			return "connectors.systemPermissionDenied";
		case "notes_unavailable":
			return "connectors.appleNotes.unavailable";
		case "voice_memos_unavailable":
			return "connectors.appleVoiceMemos.unavailable";
		case "voice_memos_unsupported":
			return "connectors.appleVoiceMemos.unsupported";
		default:
			return "connectors.connectFailed";
	}
}

/** Platform-specific user copy when displaying a `connectors.systemPermissionDenied` error. */
export function permissionDeniedDisplayKey(platform: DeviceSummary["platform"], target?: ConnectorId): string {
	if (platform !== "ios") return "connectors.systemPermissionDenied";
	if (target === "apple-calendar") return "connectors.appleCalendar.iosPermissionDenied";
	if (target === "apple-reminders" || target === "apple-reminders-write")
		return "connectors.appleReminders.iosPermissionDenied";
	return "connectors.systemPermissionDenied";
}

/** A saved grant can outlive OS access. Android reports missing runtime permission as undetermined. */
export function isGrantBlocked(id: ConnectorId, status?: ConnectorPermissionStatus): boolean {
	return (
		isBlockedPermissionStatus(status) ||
		((id === "apple-files" || id.startsWith("android-")) && status === "undetermined")
	);
}
