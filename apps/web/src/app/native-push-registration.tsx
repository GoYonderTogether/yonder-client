import type { PushTokenRegistration } from "@yonder/protocol";
import { useData, usePerson } from "@yonder/ui-data";
import { useEffect } from "react";
import {
	listenNativePushRegistration,
	nativeNotificationPermission,
	nativePushRegistration,
} from "../lib/native-notifications.ts";
import { NATIVE_NOTIFICATION_PERMISSION_CHANGED, setPushStatus } from "../lib/notification-permission.ts";
import { updatePlatform } from "../updates/drivers.ts";

/** Mounted only after this installation's device registration is acknowledged by the server. */
export function NativePushRegistration() {
	const { api, client } = useData();
	const personId = usePerson()?.id;
	useEffect(() => {
		if (!personId) return;
		let active = true;
		let unlisten: (() => void) | undefined;
		let saved: string | null | undefined;
		let enrollment: boolean | undefined;
		let granted = false;
		let revision = 0;
		const android = updatePlatform() === "android";
		let pending: Promise<void> = Promise.resolve();
		let timer: number | undefined;
		let failures = 0;
		const retry = () => {
			if (!active || timer !== undefined) return;
			setPushStatus("unavailable");
			if (failures >= 4) return;
			timer = window.setTimeout(
				() => {
					timer = undefined;
					sync();
				},
				2000 * 2 ** failures++,
			);
		};
		const register = (token: PushTokenRegistration | null) => {
			pending = pending
				.then(async () => {
					const key = token ? JSON.stringify(token) : null;
					if (!active || !!token !== granted) return;
					if (key !== saved) {
						if (token) await api.registerPushToken(token);
						else await api.unregisterPushToken();
						saved = key;
					}
					if (!active || !!token !== granted) return;
					if (android) {
						const enabled = granted && token?.provider === "fcm";
						if (enabled !== enrollment) {
							// This uses the existing system permission, not a new prompt, and binds to the current registered FCM installation only.
							await client.request("/v1/devices/update", {
								method: "POST",
								body: { channel: "stable", systemPush: enabled },
							});
							enrollment = enabled;
						}
					}
					if (!active) return;
					window.clearTimeout(timer);
					timer = undefined;
					failures = 0;
					setPushStatus(token && granted ? "ready" : "pending");
				})
				.catch(retry);
		};
		const sync = () => {
			if (document.visibilityState !== "visible") return;
			const current = ++revision;
			void nativeNotificationPermission()
				.then(async (status) => {
					if (!active || current !== revision) return;
					granted = status === "granted";
					if (!granted) {
						setPushStatus("pending");
						if (status === "denied" || status === "unsupported" || (status === "default" && saved)) register(null);
						return;
					}
					const token = await nativePushRegistration();
					if (!active || current !== revision || !granted) return;
					// An unavailable token often means the platform is still registering. Keep the last valid one.
					if (token) register(token);
					else retry();
				})
				.catch(() => {
					if (current === revision) retry();
				});
		};
		void listenNativePushRegistration((token) => {
			if (granted) register(token);
		})
			.then((dispose) => {
				if (active) unlisten = dispose;
				else dispose();
			})
			.catch(() => {})
			.finally(() => {
				if (active) sync();
			});
		const refresh = () => {
			saved = undefined;
			failures = 0;
			sync();
		};
		window.addEventListener("focus", sync);
		// APNs can return a token while its upload fails. Re-read it on reconnect, even without a focus change.
		window.addEventListener("online", sync);
		window.addEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, refresh);
		document.addEventListener("visibilitychange", sync);
		return () => {
			active = false;
			window.clearTimeout(timer);
			setPushStatus("pending");
			unlisten?.();
			window.removeEventListener("focus", sync);
			window.removeEventListener("online", sync);
			window.removeEventListener(NATIVE_NOTIFICATION_PERMISSION_CHANGED, refresh);
			document.removeEventListener("visibilitychange", sync);
		};
	}, [api, client, personId]);
	return null;
}
