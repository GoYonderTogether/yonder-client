import type { ApiClient } from "@yonder/api-client";
import type { DeviceDiagnosticsAction, DeviceDiagnosticsUpdatePolicy, DeviceInfo } from "@yonder/protocol";
import { type RealtimeConnection, useData, useSessionStore } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import { useDeviceUpdate } from "../updates/device-update-runtime.ts";
import { useUpdater } from "../updates/provider.tsx";
import { readDeveloperDiagnosticsAccess } from "./device-diagnostics-api.ts";
import {
	DIAGNOSTICS_PREFERENCE_CHANGED,
	deviceDiagnosticsEnabled,
	supportsDeviceDiagnostics,
} from "./device-diagnostics-preference.ts";

import {
	type DiagnosticSignal,
	type DiagnosticSignalEvent,
	reportDeviceDiagnostic,
	subscribeDeviceDiagnostics,
} from "./device-diagnostics-signals.ts";
import { isForeground } from "./foreground.ts";
import { createPerformanceHours } from "./performance-hours.ts";

type DiagnosticEvent = { at: string } & (
	| { action: DeviceDiagnosticsAction; outcome: "ok" | "failed" }
	| DiagnosticSignalEvent
);
type Update = (
	policy: DeviceDiagnosticsUpdatePolicy,
	current: () => boolean,
	authorized: () => Promise<boolean>,
	record: (signal: DiagnosticSignal) => void,
) => Promise<{ state: "requested" | "busy" | "unsupported" }>;
type Runtime = {
	client: ApiClient;
	realtime: Pick<RealtimeConnection, "status" | "send" | "subscribe" | "subscribeEvents">;
	enabled: () => boolean;
	mobile?: boolean;
	history?: ReturnType<typeof createPerformanceHours>;
	status: () => Record<string, unknown>;
	update: Update;
};

export function attachDeviceDiagnostics({ client, realtime, enabled, mobile, history, status, update }: Runtime) {
	const lifetime = new AbortController();
	const events: DiagnosticEvent[] = [];
	let generation = 0;
	let liveSince: number | null = null;
	const emptyQueue = () => ({ samples: 0, ge16: 0, ge50: 0, ge100: 0, ge250: 0 });
	let pointerQueueMs = emptyQueue();
	let lastRequestId: string | undefined;
	let reconnecting = false;
	const addEvent = (event: DiagnosticEvent) => {
		events.push(event);
		if (events.length > 64) events.shift();
	};
	const recordSignal = (entry: DiagnosticSignalEvent) => {
		if (!lifetime.signal.aborted && enabled()) addEvent({ at: new Date().toISOString(), ...entry });
	};
	const stopSignals = subscribeDeviceDiagnostics(recordSignal);
	const available = () => enabled() && (!mobile || document.visibilityState === "visible");

	// Cumulative thresholds for this authorized connection. No per-event storage access,
	// payload, target or timestamp history. This measures input dispatch, not paint.
	function onPointer(event: PointerEvent) {
		const now = performance.now();
		if (
			liveSince === null ||
			!event.isTrusted ||
			event.timeStamp <= 0 ||
			event.timeStamp < liveSince ||
			!isForeground()
		)
			return;
		const delay = now - event.timeStamp;
		if (!Number.isFinite(delay) || delay < 0) return;
		history?.pointer(event.timeStamp, delay);
		if (pointerQueueMs.samples >= 65_535) return;
		pointerQueueMs.samples++;
		if (delay >= 16) pointerQueueMs.ge16++;
		if (delay >= 50) pointerQueueMs.ge50++;
		if (delay >= 100) pointerQueueMs.ge100++;
		if (delay >= 250) pointerQueueMs.ge250++;
	}
	function stopLive(discard = false) {
		if (discard) history?.clear();
		if (liveSince === null) return;
		window.removeEventListener("pointerdown", onPointer, true);
		liveSince = null;
		history?.stop();
		pointerQueueMs = emptyQueue();
	}

	function refresh() {
		const current = ++generation;
		stopLive(!enabled());
		lastRequestId = undefined;
		if (!enabled()) {
			events.length = 0;
			reconnecting = false;
		}
		if (realtime.status !== "open") return;
		if (!available()) {
			realtime.send({ type: "device_diagnostics.ready", enabled: false });
			return;
		}
		void readDeveloperDiagnosticsAccess(client, lifetime.signal).then((allowed) => {
			if (lifetime.signal.aborted || current !== generation || realtime.status !== "open") return;
			if (allowed === false) history?.clear();
			const live = allowed === true && available();
			if (live) {
				liveSince = performance.now();
				history?.start();
				window.addEventListener("pointerdown", onPointer, { capture: true, passive: true });
			}
			realtime.send({ type: "device_diagnostics.ready", enabled: live });
		});
	}

	const unsubscribe = realtime.subscribe(() => {
		if (realtime.status === "reconnecting" && !reconnecting) {
			reconnecting = true;
			recordSignal({ signal: "realtime_reconnecting" });
		} else if (realtime.status === "open" && reconnecting) {
			reconnecting = false;
			recordSignal({ signal: "realtime_recovered" });
		}
		refresh();
	});
	const stopEvents = realtime.subscribeEvents((event) => {
		if (event.type !== "device_diagnostics.request") return;
		const { requestId, action, policy = "after_idle", expiresAt } = event;
		const current = generation;
		const isCurrent = () =>
			!lifetime.signal.aborted &&
			current === generation &&
			realtime.status === "open" &&
			liveSince !== null &&
			available();
		const canStart = () => isCurrent() && Date.now() < expiresAt;
		const authorized = async () => {
			const allowed = await readDeveloperDiagnosticsAccess(client, lifetime.signal);
			if (!isCurrent()) return false;
			if (!allowed) {
				stopLive(allowed === false);
				realtime.send({ type: "device_diagnostics.ready", enabled: false });
			}
			return allowed === true;
		};
		if (
			typeof requestId !== "string" ||
			!/^[a-z0-9_-]{1,100}$/i.test(requestId) ||
			requestId === lastRequestId ||
			!Number.isSafeInteger(expiresAt) ||
			!canStart() ||
			(action !== "status" && action !== "logs" && action !== "update") ||
			(policy !== "after_idle" && policy !== "install_now")
		)
			return;
		lastRequestId = requestId;

		void (async () => {
			try {
				if (!(await authorized()) || !canStart()) return;
				let dispatched = false;
				const result =
					action === "status"
						? {
								...status(),
								pointerQueueMs: { ...pointerQueueMs },
								...(history ? { performanceHours: history.snapshot() } : {}),
							}
						: action === "logs"
							? { events: [...events] }
							: await update(
									policy,
									() => dispatched && isCurrent(),
									authorized,
									(signal) => recordSignal({ signal }),
								);
				if (!canStart()) return;
				dispatched = realtime.send({ type: "device_diagnostics.result", requestId, ok: true, result });
				if (!dispatched) return;
				addEvent({ at: new Date().toISOString(), action, outcome: "ok" });
			} catch {
				if (!canStart()) return;
				realtime.send({ type: "device_diagnostics.result", requestId, ok: false });
				addEvent({ at: new Date().toISOString(), action, outcome: "failed" });
			}
		})();
	});

	window.addEventListener(DIAGNOSTICS_PREFERENCE_CHANGED, refresh);
	if (mobile) document.addEventListener("visibilitychange", refresh);
	refresh();
	return () => {
		lifetime.abort();
		stopLive(!enabled());
		window.removeEventListener(DIAGNOSTICS_PREFERENCE_CHANGED, refresh);
		if (mobile) document.removeEventListener("visibilitychange", refresh);
		unsubscribe();
		stopEvents();
		stopSignals();
		realtime.send({ type: "device_diagnostics.ready", enabled: false });
	};
}

type DiagnosticsProps = Pick<DeviceInfo, "platform" | "appVersion"> & { personId: string };

export function DeviceDiagnosticsRuntime(props: DiagnosticsProps) {
	return supportsDeviceDiagnostics() ? <NativeDeviceDiagnostics {...props} /> : null;
}

function NativeDeviceDiagnostics({ personId, platform, appVersion }: DiagnosticsProps) {
	const { client, realtime, storage } = useData();
	const updater = useUpdater();
	useEffect(() => {
		const unsubscribe = updater?.subscribe(() => {
			const { error } = updater.getSnapshot();
			if (error) reportDeviceDiagnostic(`updater_${error}_failed`);
		});
		return () => {
			unsubscribe?.();
		};
	}, [updater]);
	const runtime = useDeviceUpdate(platform);
	const runtimeRef = useRef(runtime);
	runtimeRef.current = runtime;
	useEffect(
		() =>
			attachDeviceDiagnostics({
				client,
				realtime,
				enabled: () => useSessionStore.getState().status === "signed-in" && deviceDiagnosticsEnabled(storage, personId),
				history: createPerformanceHours(storage, personId, appVersion),
				mobile: platform === "ios" || platform === "android",
				status: () => ({ platform, appVersion, updateState: runtimeRef.current.readState() }),
				update: (policy, isCurrent, isAuthorized, record) =>
					runtimeRef.current.update(policy === "install_now" ? "interrupt" : "wait", isCurrent, isAuthorized, record),
			}),
		[client, realtime, storage, personId, platform, appVersion],
	);
	return null;
}
