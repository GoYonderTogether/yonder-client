import { useData, usePerson } from "@yonder/ui-data";
import { useEffect } from "react";
import { isTauri } from "../lib/keychain.ts";
import { NATIVE_NOTIFICATION_PERMISSION_CHANGED } from "../lib/notification-permission.ts";
import { browserNotificationPermission, confirmWebPush, subscribeWebPush, webPushSupported } from "../lib/web-push.ts";

/**
 * Keeps this browser's Web Push subscription registered with the server
 * (docs/notifications.md 第二节). The subscription lives in the browser and survives a sign-out;
 * the server's row does not, so a signed-in browser that already has permission re-registers it.
 *
 * Mounted only for the browser app: the desktop and mobile shells register their own token.
 */
export function WebPushRegistration() {
	const { api, realtime } = useData();
	const personId = usePerson()?.id;
	useEffect(() => {
		if (!personId || isTauri() || !webPushSupported()) return;
		let active = true;
		let syncing = false;
		const sync = () => {
			if (document.visibilityState !== "visible" || syncing) return;
			if (browserNotificationPermission() !== "granted") {
				confirmWebPush(undefined);
				return;
			}
			syncing = true;
			void api
				.pushKey()
				.then(async ({ publicKey }) => {
					if (!active) return;
					const registration = publicKey ? await subscribeWebPush(publicKey) : null;
					if (!active) return;
					if (browserNotificationPermission() !== "granted") return;
					if (registration) await api.registerPushToken(registration);
					if (active) confirmWebPush(registration?.token);
				})
				.catch(() => {
					if (active) confirmWebPush(undefined);
				})
				.finally(() => {
					syncing = false;
				});
		};
		window.addEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, sync);
		window.addEventListener("focus", sync);
		document.addEventListener("visibilitychange", sync);
		// A socket that reconnects is also a moment the server may have lost this subscription.
		const unsubscribe = realtime.subscribe(sync);
		sync();
		return () => {
			active = false;
			confirmWebPush(undefined);
			window.removeEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, sync);
			window.removeEventListener("focus", sync);
			document.removeEventListener("visibilitychange", sync);
			unsubscribe();
		};
	}, [api, realtime, personId]);
	return null;
}
