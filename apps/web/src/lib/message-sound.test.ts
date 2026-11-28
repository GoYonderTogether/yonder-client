// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";

const platform = vi.hoisted(() => ({ desktop: true, mobile: false }));
vi.mock("./platform.ts", () => ({ isDesktopExperience: () => platform.desktop }));
vi.mock("./native-notifications.ts", () => ({ isNativeMobileNotifications: () => platform.mobile }));

import {
	MESSAGE_SOUND_KEY,
	messageSoundAvailable,
	messageSoundEnabled,
	playMessageSound,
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

const started = vi.fn();
beforeEach(() => {
	platform.desktop = true;
	platform.mobile = false;
	started.mockClear();
	vi.stubGlobal(
		"AudioContext",
		class {
			state = "running";
			destination = {};
			resume = async () => {};
			decodeAudioData = async () => ({});
			createBufferSource() {
				return { connect: () => {}, start: started } as unknown as AudioBufferSourceNode;
			}
		},
	);
	vi.stubGlobal("fetch", async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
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

test("a desktop with the sound on plays it once", async () => {
	await playMessageSound(memory());
	expect(started).toHaveBeenCalledTimes(1);
});

test("a desktop with the sound off stays silent", async () => {
	const storage = memory();
	setMessageSoundEnabled(storage, false);
	await playMessageSound(storage);
	expect(started).not.toHaveBeenCalled();
});

test("a phone never has a sound of its own, in the app or in a mobile browser", async () => {
	platform.mobile = true;
	expect(messageSoundAvailable()).toBe(false);
	await playMessageSound(memory());
	platform.mobile = false;
	platform.desktop = false;
	expect(messageSoundAvailable()).toBe(false);
	await playMessageSound(memory());
	expect(started).not.toHaveBeenCalled();
});
