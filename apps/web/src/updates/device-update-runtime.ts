import { useRef } from "react";
import type { DiagnosticSignal } from "../lib/device-diagnostics-signals.ts";
import { deviceWorkForUpdate, hasDeviceWork } from "../lib/device-work.ts";
import { type LocalFilesContext, useLocalFilesContext } from "../lib/local-files.ts";
import { localTasksForUpdate } from "../lib/local-task-run.ts";
import { type DeviceUpdatePolicy, type DeviceUpdateState, executeDeviceUpdate } from "./device-update.ts";
import { useOfferedUpdate, useUpdater, useUpdateSettings } from "./provider.tsx";

export type DeviceUpdateGuard = {
	recording: boolean;
	recordingInfo?: { id: string; title: string; paused: boolean } | undefined;
	context?: LocalFilesContext | null;
	draft?: unknown;
	shortVoice: boolean;
	busy: () => boolean;
	persist: () => Promise<boolean>;
};

export type RestartItem = {
	id: string;
	title: string;
	kind: "recording" | "task" | "background";
	botName?: string;
	recovery: "resume" | "wait";
};

export function readRestartImpact(guard: DeviceUpdateGuard) {
	const { context, recordingInfo } = guard;
	const tasks = context ? localTasksForUpdate(context) : [];
	const items: RestartItem[] = deviceWorkForUpdate(context).map((work) => ({
		...work,
		kind: "background",
		recovery: "wait",
	}));
	for (const { id, title } of tasks) {
		if (title.trim()) items.push({ id, title, kind: "task", recovery: "wait" });
	}
	if (guard.recording && recordingInfo && !recordingInfo.paused && recordingInfo.title.trim()) {
		items.push({ id: recordingInfo.id, title: recordingInfo.title, kind: "recording", recovery: "resume" });
	}
	const blocked =
		guard.shortVoice ||
		guard.busy() ||
		hasDeviceWork() ||
		tasks.length > 0 ||
		(guard.recording && !recordingInfo?.paused && !recordingInfo?.title.trim());
	return { blocked, items };
}

export function canRestartWith(guard: DeviceUpdateGuard, confirmed: readonly RestartItem[]) {
	const { blocked, items } = readRestartImpact(guard);
	return (
		!blocked &&
		items.every((item) =>
			confirmed.some(
				(previous) =>
					item.id === previous.id &&
					item.kind === previous.kind &&
					item.recovery === previous.recovery &&
					item.title === previous.title,
			),
		)
	);
}

let readGuard: (() => DeviceUpdateGuard) | undefined;
export function registerDeviceUpdateGuard(read: () => DeviceUpdateGuard) {
	readGuard = read;
	return () => {
		if (readGuard === read) readGuard = undefined;
	};
}

const diagnosticFromUpdate: Partial<Record<DeviceUpdateState, DiagnosticSignal>> = {
	waiting: "remote_update_waiting",
	failed: "remote_update_failed",
	cancelled: "remote_update_cancelled",
	up_to_date: "remote_update_up_to_date",
	restarting: "remote_update_restart",
	installer_opened: "remote_update_installer_opened",
	android_permission_required: "remote_update_install_permission_required",
	app_store_user_action_required: "remote_update_store_opened",
	testflight_opened: "remote_update_store_opened",
	no_app_store_offer: "remote_update_no_offer",
	no_testflight_offer: "remote_update_no_offer",
};

const WAIT_LIMIT_MS = 30 * 60_000;
const RETRY_INTERVAL_MS = 1000;

export function useDeviceUpdate(platform: string) {
	const updater = useUpdater();
	const readOffer = useOfferedUpdate()?.readOffer;
	const settings = useUpdateSettings()?.state;
	const appleChannel = settings?.data?.channel ?? "stable";
	const context = useLocalFilesContext();
	const active = useRef(false);
	const state = useRef<DeviceUpdateState | undefined>(undefined);
	const latest = useRef({ updater, readOffer, context });
	latest.current = { updater, readOffer, context };

	const update = async (
		policy: DeviceUpdatePolicy,
		isSessionCurrent: () => boolean,
		isAuthorized: () => Promise<boolean>,
		record?: (signal: DiagnosticSignal) => void,
	) => {
		if (!updater && (platform !== "ios" || !readOffer)) return { state: "unsupported" as const };
		if (active.current || (platform === "ios" && settings?.isPending)) return { state: "busy" as const };
		active.current = true;
		const isCurrent = () =>
			isSessionCurrent() && latest.current.updater === updater && latest.current.readOffer === readOffer;
		const stopped = new Set<string>();
		const tasks = () => (latest.current.context ? localTasksForUpdate(latest.current.context) : []);
		const safe = (guard: DeviceUpdateGuard | undefined): guard is DeviceUpdateGuard =>
			!!guard &&
			!guard.busy() &&
			!guard.shortVoice &&
			(!guard.recording || (policy === "interrupt" && updater?.platform === "desktop"));
		const canInstall = () => isCurrent() && safe(readGuard?.()) && !hasDeviceWork() && tasks().length === 0;
		const onState = (next: DeviceUpdateState) => {
			if (state.current === next) return;
			state.current = next;
			const signal = diagnosticFromUpdate[next];
			if (signal) record?.(signal);
		};
		async function waitForIdle() {
			const deadline = Date.now() + WAIT_LIMIT_MS;
			while (isCurrent() && Date.now() < deadline) {
				const guard = readGuard?.();
				if (safe(guard) && !hasDeviceWork()) {
					const running = tasks();
					if (running.length === 0) {
						if ((await guard.persist()) && canInstall()) {
							if (!(await isAuthorized())) return false;
							if (canInstall()) return true;
						}
					}
					if (policy === "interrupt" && running.some(({ id }) => !stopped.has(id))) {
						if (!(await isAuthorized()) || !isCurrent()) return false;
						for (const task of running) {
							if (!isCurrent()) return false;
							if (stopped.has(task.id)) continue;
							stopped.add(task.id);
							await task.stop();
						}
					}
				}
				onState("waiting");
				await new Promise<void>((resolve) => setTimeout(resolve, RETRY_INTERVAL_MS));
			}
			return false;
		}

		// Send the dispatch receipt before any operation can restart the process.
		setTimeout(() => {
			void executeDeviceUpdate({
				updater,
				readOffer: async () => {
					if (!readOffer) return null;
					if (platform === "ios" && appleChannel === "stable") {
						const { getIdentifier } = await import("@tauri-apps/api/app");
						if ((await getIdentifier()) !== "net.yonderbot.app") return null;
					}
					return isCurrent() ? readOffer(undefined, true) : null;
				},
				appleChannel,
				isCurrent,
				canInstall,
				waitForIdle,
				onState,
				openAppleUpdate: async (url) => {
					const { invoke } = await import("@tauri-apps/api/core");
					if (!canInstall()) throw new Error("Update cancelled");
					await invoke("plugin:opener|open_url", { url });
				},
			})
				.then(onState, () => onState("failed"))
				.finally(() => {
					active.current = false;
				});
		}, 0);
		return { state: "requested" as const };
	};

	return { update, readState: () => state.current };
}
