import type { DeviceInfo } from "@yonder/protocol";
import type { Storage } from "@yonder/ui-data";
import { createContext, useContext, useMemo } from "react";
import { initializeLanDiscovery } from "./device-links-preference.ts";
import { isTauri } from "./keychain.ts";

export const SystemDeviceName = createContext<string | null>(null);

export async function loadSystemDeviceName(): Promise<string | null> {
	if (!isTauri()) return null;
	try {
		const { invoke } = await import("@tauri-apps/api/core");
		return await invoke<string | null>("plugin:yonder-device-info|system_name");
	} catch {
		return null;
	}
}

/**
 * Sync the native-persisted installation ID into WebView storage before device registration runs
 * so clearing or switching WebView storage origins never mints a duplicate device record.
 */
export async function loadStableInstallationId(storage: Storage): Promise<string | null> {
	if (!isTauri()) return null;
	try {
		const legacyId = storage.get("installation-id");
		const { invoke } = await import("@tauri-apps/api/core");
		// Native persisted IDs take precedence. Only adoption of our fresh UUID marks a new install:
		// older versions removed the LAN preference on opt-out, so a missing key alone is ambiguous.
		const candidate = legacyId === null ? crypto.randomUUID() : null;
		const id = await invoke<string | null>("plugin:yonder-device-info|installation_id", {
			legacyId: legacyId ?? candidate,
		});
		const normalized = typeof id === "string" ? id.trim() : "";
		if (!normalized) return null;
		storage.set("installation-id", normalized);
		if (normalized === candidate && storage.get("installation-id") === normalized) initializeLanDiscovery(storage);
		return normalized;
	} catch {
		return null;
	}
}

export function useDeviceInfo(storage: Storage, appVersion: string) {
	const systemName = useContext(SystemDeviceName);
	return useMemo(() => deviceInfo(storage, appVersion, systemName), [storage, appVersion, systemName]);
}

export function deviceInfo(
	storage: Storage,
	appVersion: string,
	systemName?: string | null,
): DeviceInfo & { installationId: string } {
	let installationId = storage.get("installation-id");
	if (!installationId) {
		installationId = crypto.randomUUID();
		storage.set("installation-id", installationId);
	}
	const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
	const touchPoints = typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints;
	const os = /Android/i.test(ua)
		? "android"
		: /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1)
			? "ios"
			: /Macintosh|Mac OS X/i.test(ua)
				? "macos"
				: /Windows/i.test(ua)
					? "windows"
					: /Linux/i.test(ua)
						? "linux"
						: "web";
	const names = {
		android: "Android",
		ios: "iPhone / iPad",
		macos: "Mac",
		windows: "Windows PC",
		linux: "Linux",
		web: "Web browser",
	};
	const native = isTauri();
	const name = native && typeof systemName === "string" ? systemName.trim() : "";
	return {
		installationId,
		name: name && name.length <= 128 ? name : names[os],
		platform: native ? os : "web",
		appVersion,
	};
}
