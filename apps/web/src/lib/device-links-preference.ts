import type { Storage } from "@yonder/ui-data";
import { useData } from "@yonder/ui-data";
import { useEffect, useState, useSyncExternalStore } from "react";

import { isContactWindow } from "./contact-window.ts";
import { isTauri } from "./keychain.ts";

import { isDesktopExperience } from "./platform.ts";

type DeviceLink = "host" | "lan";

export function hostBridgeSupported(): boolean {
	return isDesktopExperience() && !isContactWindow();
}

const DEVICE_LINKS_KEY = "yonder.device-links.opt-in.v2";
export const DEVICE_LINKS_PREFERENCE_CHANGED = "yonder:device-links-preference-changed";

export function lanDirectSupported(): boolean {
	return isTauri() && !isContactWindow();
}

// Called only during shell boot, before mounting the runtimes. Local discovery defaults
// must not opt the installation into the separate browser-to-desktop localhost bridge.
export function initializeLanDiscovery(storage: Storage) {
	if (lanDirectSupported() && storage.get(DEVICE_LINKS_KEY) === null) storage.set(DEVICE_LINKS_KEY, "lan");
}

export function deviceLinksEnabled(storage: Storage, mode: DeviceLink = "lan"): boolean {
	const value = storage.get(DEVICE_LINKS_KEY);
	return value === "1" || value === mode;
}

export function setDeviceLinksEnabled(storage: Storage, enabled: boolean, mode: DeviceLink = "lan"): boolean {
	// The legacy "1" grants both. Read the sibling from storage, not a stale render.
	const other = mode === "lan" ? "host" : "lan";
	const keepOther = deviceLinksEnabled(storage, other);
	storage.set(DEVICE_LINKS_KEY, enabled ? (keepOther ? "1" : mode) : keepOther ? other : "0");
	if (typeof window !== "undefined") window.dispatchEvent(new Event(DEVICE_LINKS_PREFERENCE_CHANGED));
	return deviceLinksEnabled(storage, mode);
}

export function useDeviceLinksEnabled(mode: DeviceLink = "lan"): [boolean, (enabled: boolean) => void] {
	const { storage } = useData();
	const [enabled, setEnabled] = useState(() => deviceLinksEnabled(storage, mode));

	useEffect(() => {
		setEnabled(deviceLinksEnabled(storage, mode));
		if (typeof window === "undefined") return;
		const sync = () => setEnabled(deviceLinksEnabled(storage, mode));
		window.addEventListener(DEVICE_LINKS_PREFERENCE_CHANGED, sync);
		return () => window.removeEventListener(DEVICE_LINKS_PREFERENCE_CHANGED, sync);
	}, [storage, mode]);

	return [
		enabled,
		(next: boolean) => {
			setEnabled(setDeviceLinksEnabled(storage, next, mode));
		},
	];
}

let unavailable = false;
const listeners = new Set<() => void>();
export function setLanUnavailable(value: boolean) {
	if (unavailable === value) return;
	unavailable = value;
	for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
export function useLanUnavailable() {
	return useSyncExternalStore(
		subscribe,
		() => unavailable,
		() => false,
	);
}
