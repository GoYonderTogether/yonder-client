import { useData, usePerson } from "@yonder/ui-data";
import { useEffect } from "react";
import { isTauri } from "../lib/keychain.ts";
import { NATIVE_NOTIFICATION_PERMISSION_CHANGED, setPushStatus } from "../lib/notification-permission.ts";
import {
	browserNotificationPermission,
	confirmWebPush,
	subscribeWebPush,
	webPushEnabled,
	webPushSupported,
} from "../lib/web-push.ts";

import { shareNotificationArtwork } from "./web-notification-artwork.ts";

/** One writer per signed-in browser. Permission alone never confirms server delivery. */
export function WebPushRegistration() {
	const { api, realtime } = useData();
	const personId = usePerson()?.id;
	useEffect(() => {
		if (!personId || isTauri() || !webPushSupported()) return;
		let active = true;
		let syncing = false;
		let needsRemoval = Notification.permission === "denied" || !webPushEnabled();

		const sync = async () => {
			if (!active || syncing) return;
			const allowed = browserNotificationPermission() === "granted";
			if (allowed && document.visibilityState !== "visible") return;
			syncing = true;
			try {
				if (!allowed) {
					confirmWebPush(undefined);
					setPushStatus("pending");
					// A revoked permission can leave a stale registration on the server.
					if (needsRemoval) {
						await api.unregisterPushToken();
						needsRemoval = false;
					}
					return;
				}
				needsRemoval = true;
				const { publicKey } = await api.pushKey();
				if (!active) return;
				const registration = publicKey ? await subscribeWebPush(publicKey) : null;
				if (!active || browserNotificationPermission() !== "granted") return;
				if (registration) await api.registerPushToken(registration);
				if (!active || browserNotificationPermission() !== "granted") return;
				if (registration) void shareNotificationArtwork().catch(() => undefined);
				confirmWebPush(registration?.token);
				setPushStatus(registration ? "ready" : "unavailable");
			} catch {
				if (active) {
					confirmWebPush(undefined);
					setPushStatus("unavailable");
				}
			} finally {
				syncing = false;
				// A permission change during registration must win over the old response.
				if (active && allowed !== (browserNotificationPermission() === "granted")) void sync();
			}
		};
		const retry = () => {
			if (browserNotificationPermission() === "granted") setPushStatus("pending");
			void sync();
		};
		window.addEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, retry);
		window.addEventListener("focus", sync);
		window.addEventListener("online", sync);
		document.addEventListener("visibilitychange", sync);
		const unsubscribe = realtime.subscribe(() => {
			if (realtime.status === "open") void sync();
		});
		void sync();
		return () => {
			active = false;
			confirmWebPush(undefined);
			setPushStatus("pending");
			window.removeEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, retry);
			window.removeEventListener("focus", sync);
			window.removeEventListener("online", sync);
			document.removeEventListener("visibilitychange", sync);
			unsubscribe();
		};
	}, [api, realtime, personId]);
	return null;
}
