/**
 * The sound that goes with a message notification, and when it is allowed to play.
 *
 * Only the desktop app and a desktop browser have a sound of their own. A phone keeps whatever its
 * system does (APNs "default" on iOS, the channel's default on Android), so nothing here plays there.
 * The person can turn the sound off in 「我 › 通用 › 消息通知」; the choice belongs to this device.
 *
 * The sound follows the notification: it plays only when a notification is actually presented, never
 * for one that was suppressed because the window is in front or the chat is open.
 *
 * Web Audio plays it because the Notification API's `sound` option is not supported by any browser.
 */
import type { Storage } from "@yonder/ui-data";
import { isNativeMobileNotifications } from "./native-notifications.ts";
import { isDesktopExperience } from "./platform.ts";

export const MESSAGE_SOUND_URL = "/sounds/message.wav";
/** Per device, absent means on. */
export const MESSAGE_SOUND_KEY = "notification-sound";

/** Whether this device can have a message sound at all. A phone never does. */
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

let context: AudioContext | undefined;
let buffer: Promise<AudioBuffer | null> | undefined;

function load(audio: AudioContext): Promise<AudioBuffer | null> {
	buffer ??= fetch(MESSAGE_SOUND_URL)
		.then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error("no sound"))))
		.then((data) => audio.decodeAudioData(data))
		.catch(() => {
			// A missing file or an undecodable one is retried on the next message.
			buffer = undefined;
			return null;
		});
	return buffer;
}

/** Plays the message sound once when this device may. Failures are silent: the notification is what matters. */
export async function playMessageSound(storage: Storage): Promise<void> {
	if (!messageSoundAvailable() || !messageSoundEnabled(storage) || typeof AudioContext === "undefined") return;
	try {
		context ??= new AudioContext();
		const audio = context;
		if (audio.state === "suspended") await audio.resume();
		const decoded = await load(audio);
		if (!decoded) return;
		const source = audio.createBufferSource();
		source.buffer = decoded;
		source.connect(audio.destination);
		source.start();
	} catch {
		// Autoplay policy can refuse a context nobody has interacted with.
	}
}
