import type { ConnectorWatchItem } from "@yonder/protocol";
import { useWatches } from "@yonder/ui-data";
import type { TFunction } from "i18next";
import { relativeTime } from "./memory/memory-who.ts";

export function useIntakeWatch(sessionId?: string): ConnectorWatchItem | undefined {
	// Every visible entry shares one watch-list query. Never fetch or poll a task per message.
	const watches = useWatches(Boolean(sessionId));
	if (!sessionId || !watches.isSuccess || watches.isPlaceholderData || watches.isPaused) return;
	let match: ConnectorWatchItem | undefined;
	for (const row of watches.data.connectors ?? []) {
		if (row.sessionId !== sessionId) continue;
		if (match && (row.deviceId !== match.deviceId || row.connectorId !== match.connectorId)) return;
		if (
			!match ||
			(row.lastCheckedAt ?? "") > (match.lastCheckedAt ?? "") ||
			(row.lastCheckedAt === match.lastCheckedAt && row.online && !match.online)
		)
			match = row;
	}
	return match;
}

export function watchCheck(row: ConnectorWatchItem, t: TFunction): string | null {
	if (row.connectorId.startsWith("custom:") && row.lastCheckOutcome === "error") return t("tasks.watchFailed");
	if (!row.lastCheckedAt || !Number.isFinite(Date.parse(row.lastCheckedAt))) return null;
	if (!row.lastCheckOutcome) return row.lastCheckCount > 0 ? t("tasks.watchPending") : null;
	if (row.lastCheckOutcome === "enqueued" && !(row.lastCheckCount > 0)) return null;
	const result = {
		no_change: "tasks.watchQuiet",
		error: "tasks.watchFailed",
		enqueued: "tasks.watchEnqueued",
		device_offline: "tasks.watchUnavailable",
	} as const;
	return t(result[row.lastCheckOutcome]);
}

/** A probe is historical evidence. Reachability now cannot replace the task's state. */
export function watchFacts(row: ConnectorWatchItem, now: Date, locale: string, t: TFunction) {
	const at = row.lastCheckedAt;
	const checked =
		at && Number.isFinite(Date.parse(at))
			? t("tasks.intakeChecked", { at: relativeTime(at, now, locale, t("memory.justNow")) })
			: null;
	const state = row.status === "paused" ? t("tasks.paused") : row.status === "idle" ? t("tasks.watchIdle") : null;
	return {
		state,
		device: row.online ? null : t("tasks.watchOffline"),
		checked,
		result: watchCheck(row, t) ?? (!checked && !state ? t("tasks.watchUnchecked") : null),
	};
}
