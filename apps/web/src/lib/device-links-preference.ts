import type { Storage } from "@yonder/ui-data";
import { useData } from "@yonder/ui-data";
import { useEffect, useState } from "react";

const DEVICE_LINKS_KEY = "yonder.device-links.opt-in.v2";
export const DEVICE_LINKS_PREFERENCE_CHANGED = "yonder:device-links-preference-changed";

/** Opt-in only: legacy implicit defaults are never treated as consent for LAN discovery. */
export function deviceLinksEnabled(storage: Storage): boolean {
	return storage.get(DEVICE_LINKS_KEY) === "1";
}

export function setDeviceLinksEnabled(storage: Storage, enabled: boolean): boolean {
	if (enabled) storage.set(DEVICE_LINKS_KEY, "1");
	else storage.remove(DEVICE_LINKS_KEY);
	if (typeof window !== "undefined") window.dispatchEvent(new Event(DEVICE_LINKS_PREFERENCE_CHANGED));
	return deviceLinksEnabled(storage);
}

export function useDeviceLinksEnabled(): [boolean, (enabled: boolean) => void] {
	const { storage } = useData();
	const [enabled, setEnabled] = useState(() => deviceLinksEnabled(storage));

	useEffect(() => {
		setEnabled(deviceLinksEnabled(storage));
		if (typeof window === "undefined") return;
		const sync = () => setEnabled(deviceLinksEnabled(storage));
		window.addEventListener(DEVICE_LINKS_PREFERENCE_CHANGED, sync);
		return () => window.removeEventListener(DEVICE_LINKS_PREFERENCE_CHANGED, sync);
	}, [storage]);

	return [
		enabled,
		(next: boolean) => {
			setEnabled(setDeviceLinksEnabled(storage, next));
		},
	];
}
