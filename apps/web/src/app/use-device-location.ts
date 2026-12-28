import { keys, useData, useDataQueryClient, useSessionStore } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import type { MeetingRecording } from "../features/meetings/index.ts";
import { currentLocationConnector, requestLocationForSend } from "../lib/current-location-connector.ts";
import { deviceLocationSession } from "../lib/device-location.ts";
import { isForeground, subscribeForeground } from "../lib/foreground.ts";
import { isTauri } from "../lib/keychain.ts";
import { appleResourcesSupported, notifyLocalFilesChanged, useLocalFilesContext } from "../lib/local-files.ts";
import { currentPlatform } from "../lib/platform.ts";

function locationPlatform() {
	if (!isTauri()) return;
	const platform = currentPlatform();
	if (platform !== "desktop") return platform;
	if (appleResourcesSupported()) return "macos" as const;
}

// A macOS permission sheet can take focus. Resume only this send, never a later
// focus event after an offline transition, session change or a new request.
function waitForFocus(signal: AbortSignal, expires: number): Promise<void> {
	if (isForeground() || signal.aborted || Date.now() >= expires) return Promise.resolve();
	return new Promise((resolve) => {
		const stop = subscribeForeground(() => {
			if (isForeground()) finish();
		});
		const timer = setTimeout(finish, expires - Date.now());
		signal.addEventListener("abort", finish);
		function finish() {
			stop();
			clearTimeout(timer);
			signal.removeEventListener("abort", finish);
			resolve();
		}
	});
}

type Session = {
	refresh: () => void;
	update?: ReturnType<typeof deviceLocationSession>["update"];
};

export function useDeviceLocation(ownerId: string | null, active: MeetingRecording | undefined) {
	const context = useLocalFilesContext();
	const { api } = useData();
	const query = useDataQueryClient();
	const session = useRef<Session | null>(null);
	const pending = useRef<AbortController | undefined>(undefined);
	const interrupted = useRef(0);
	const recording = useRef(active);
	recording.current = active;

	useEffect(() => {
		const platform = locationPlatform();
		if (!context || context.ownerId !== ownerId || !platform) return;
		const changed = () => {
			void query.invalidateQueries({ queryKey: keys.connectors.list() });
			notifyLocalFilesChanged();
		};
		const interrupt = () => {
			interrupted.current++;
		};
		// An already bound Mac is served by LocalFilesRuntime. It has neither a
		// collector nor a policy poller, including when an audio recording is active.
		if (platform === "macos") {
			session.current = { refresh: changed };
			const offline = () => {
				interrupt();
				pending.current?.abort();
			};
			const stop = subscribeForeground(() => {
				if (!isForeground()) interrupt();
			});
			window.addEventListener("offline", offline);
			return () => {
				session.current = null;
				offline();
				stop();
				window.removeEventListener("offline", offline);
			};
		}
		const sync = currentLocationConnector(api, context, platform, changed);
		const command =
			platform === "ios"
				? "plugin:yonder-notifications|location_samples"
				: "plugin:yonder-android-resources|locationSamples";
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
		session.current?.update?.(
			row && row.ownerId === ownerId && row.state === "recording"
				? { id: row.id, at: Date.now(), elapsed: row.durationMs }
				: null,
		);
	}, [active, ownerId]);

	return function locationForSend(sameChat: () => boolean) {
		const instance = session.current;
		const platform = locationPlatform();
		if (!instance || !context || context.ownerId !== ownerId || !platform || !isForeground() || !navigator.onLine)
			return;
		let epoch = interrupted.current;
		const expires = Date.now() + 30_000;
		let requested = false;
		const current = () => instance === session.current && useSessionStore.getState().status === "signed-in";
		const active = () =>
			current() &&
			sameChat() &&
			isForeground() &&
			navigator.onLine &&
			epoch === interrupted.current &&
			Date.now() < expires;
		return {
			active,
			async request(live: () => boolean, messageId: string) {
				if (requested || !active() || !live()) return;
				requested = true;
				pending.current?.abort();
				const controller = new AbortController();
				pending.current = controller;
				const allowed = () => !controller.signal.aborted && active() && live();
				const granted = await requestLocationForSend(api, context, platform, allowed, async () => {
					await waitForFocus(controller.signal, expires);
					epoch = interrupted.current;
					return allowed();
				}).catch(() => false);
				if (!live() || !current() || controller.signal.aborted) return;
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
