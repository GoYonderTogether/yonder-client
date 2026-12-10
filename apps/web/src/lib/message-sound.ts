import type { Storage } from "@yonder/ui-data";
import { isNativeMobileNotifications } from "./native-notifications.ts";
import { isDesktopExperience } from "./platform.ts";

/** Per device, absent means on. */
export const MESSAGE_SOUND_KEY = "notification-sound";

/** Whether the app exposes its own sound switch. Phones use their system settings. */
export function messageSoundAvailable(): boolean {
	return isDesktopExperience() && !isNativeMobileNotifications();
}

export function messageSoundEnabled(storage: Storage): boolean {
	return storage.get(MESSAGE_SOUND_KEY) !== "off";
}

export function setMessageSoundEnabled(storage: Storage, enabled: boolean): void {
	if (enabled) storage.remove(MESSAGE_SOUND_KEY);
	else storage.set(MESSAGE_SOUND_KEY, "off");
}
