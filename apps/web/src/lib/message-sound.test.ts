// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";

const platform = vi.hoisted(() => ({ desktop: true, mobile: false }));
vi.mock("./platform.ts", () => ({ isDesktopExperience: () => platform.desktop }));
vi.mock("./native-notifications.ts", () => ({ isNativeMobileNotifications: () => platform.mobile }));

import {
	MESSAGE_SOUND_KEY,
	messageSoundAvailable,
	messageSoundEnabled,
	setMessageSoundEnabled,
} from "./message-sound.ts";

function memory() {
	const values = new Map<string, string>();
	return {
		get: (key: string) => values.get(key) ?? null,
		set: (key: string, value: string) => void values.set(key, value),
		remove: (key: string) => void values.delete(key),
		clear: () => values.clear(),
	};
}

beforeEach(() => {
	platform.desktop = true;
	platform.mobile = false;
});

test("the sound is on until the person turns it off, and the choice is kept on this device", () => {
	const storage = memory();
	expect(messageSoundEnabled(storage)).toBe(true);
	setMessageSoundEnabled(storage, false);
	expect(storage.get(MESSAGE_SOUND_KEY)).toBe("off");
	expect(messageSoundEnabled(storage)).toBe(false);
	setMessageSoundEnabled(storage, true);
	expect(storage.get(MESSAGE_SOUND_KEY)).toBeNull();
	expect(messageSoundEnabled(storage)).toBe(true);
});

test("only desktop clients expose a sound switch", () => {
	expect(messageSoundAvailable()).toBe(true);
	platform.mobile = true;
	expect(messageSoundAvailable()).toBe(false);
	platform.mobile = false;
	platform.desktop = false;
	expect(messageSoundAvailable()).toBe(false);
});
