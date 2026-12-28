import { isContactWindow } from "./contact-window.ts";
import { isDesktopExperience, isMacDesktopShell } from "./platform.ts";

export type MacDesktopPermission = "screenRecording" | "accessibility";
export type MacPermission = "microphone" | "notifications" | "diskAccess" | MacDesktopPermission;
export type MacPermissionStatus = "granted" | "default" | "denied" | "unknown";
type MacDesktopPermissionStatus = "granted" | "off" | "unknown";
export type MacLoginItemStatus = "enabled" | "disabled" | "approval" | "unavailable";

export function supportsMacPermissions() {
	return isMacDesktopShell() && isDesktopExperience() && !isContactWindow();
}

async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<T>(`plugin:yonder-mac-permissions|${name}`, args);
}

export const macPermissionStatus = (options?: { includeDiskAccess: boolean }) =>
	command<
		{ microphone: MacPermissionStatus } & Partial<
			Record<MacDesktopPermission | "diskAccess", MacDesktopPermissionStatus>
		>
	>("permission_status", options);
export const openMacPermissionSettings = (permission: MacPermission) => command<void>("open_settings", { permission });
export const requestMacMicrophone = () => command<boolean>("request_microphone");
export const macLoginItemStatus = () => command<MacLoginItemStatus>("login_item_status");
export const setMacLoginItem = (enabled: boolean) => command<MacLoginItemStatus>("set_login_item", { enabled });
