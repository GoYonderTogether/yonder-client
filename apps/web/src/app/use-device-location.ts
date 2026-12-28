import { keys, useData, useDataQueryClient, useSessionStore } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import type { MeetingRecording } from "../features/meetings/index.ts";
import { currentLocationConnector, requestLocationForSend } from "../lib/current-location-connector.ts";
import { deviceLocationSession } from "../lib/device-location.ts";
import { isForeground, subscribeForeground } from "../lib/foreground.ts";
import { isTauri } from "../lib/keychain.ts";
import { notifyLocalFilesChanged, useLocalFilesContext } from "../lib/local-files.ts";
import { currentPlatform } from "../lib/platform.ts";

export function useDeviceLocation(ownerId: string | null, active: MeetingRecording | undefined) {
	const context = useLocalFilesContext();
	const { api } = useData();
	const query = useDataQueryClient();
	const session = useRef<ReturnType<typeof deviceLocationSession> | null>(null);
	const interrupted = useRef(0);
	const recording = useRef(active);
	recording.current = active;

	useEffect(() => {
		const platform = currentPlatform();
		if (!context || context.ownerId !== ownerId || !isTauri() || platform === "desktop") return;
		const command =
			platform === "ios"
				? "plugin:yonder-notifications|location_samples"
				: "plugin:yonder-android-resources|locationSamples";
		const sync = currentLocationConnector(api, context, platform, () => {
			void query.invalidateQueries({ queryKey: keys.connectors.list() });
			notifyLocalFilesChanged();
		});
		const instance = deviceLocationSession(
			api,
			context.deviceId,
			async (lease, mode) => {
				const { invoke } = await import("@tauri-apps/api/core");
				return invoke(command, { lease, mode });
			},
			() => useSessionStore.getState().status === "signed-in",
			sync,
		);
		session.current = instance;
		const interrupt = () => {
			interrupted.current++;
		};
		const unsubscribe = subscribeForeground(() => {
			if (!isForeground()) interrupt();
			instance.refresh();
		});
		window.addEventListener("offline", interrupt);
		window.addEventListener("online", instance.refresh);
		const row = recording.current;
		if (row && row.ownerId === ownerId && row.state === "recording") {
			instance.update({ id: row.id, elapsed: row.durationMs, at: Date.now() });
		} else instance.refresh();
		return () => {
			session.current = null;
			instance.close();
			window.removeEventListener("offline", interrupt);
			window.removeEventListener("online", instance.refresh);
			unsubscribe();
		};
	}, [api, context, ownerId, query]);
	useEffect(() => {
		const row = active;
		session.current?.update(
			row && row.ownerId === ownerId && row.state === "recording"
				? { id: row.id, at: Date.now(), elapsed: row.durationMs }
				: null,
		);
	}, [active, ownerId]);

	return function locationForSend(sameChat: () => boolean) {
		const instance = session.current;
		const platform = currentPlatform();
		if (
			!instance ||
			!context ||
			context.ownerId !== ownerId ||
			platform === "desktop" ||
			!isForeground() ||
			!navigator.onLine
		)
			return;
		const epoch = interrupted.current;
		const expires = Date.now() + 30_000;
		const current = () => instance === session.current && useSessionStore.getState().status === "signed-in";
		const active = () =>
			current() && sameChat() && isForeground() && epoch === interrupted.current && Date.now() < expires;
		return {
			active,
			async request(live: () => boolean, messageId: string) {
				const granted = await requestLocationForSend(api, context, platform, () => active() && live()).catch(
					() => false,
				);
				if (!live() || !current()) return;
				if (!granted) {
					await api.currentLocationUnavailable(context.deviceId, messageId, AbortSignal.timeout(5000));
					return;
				}
				// The system sheet can temporarily blur the app. Recheck the same session on return.
				if (isForeground()) instance.refresh();
			},
		};
	};
}
