import type { ConnectorInstance, Schedule, ScheduledRecordBinding } from "@yonder/protocol";
import type { useWatches } from "@yonder/ui-data";
import type { TFunction } from "i18next";
import { sourceSyncFailed } from "../features/me/connectors/custom-connector-receipt.ts";
import { describePlan, planStatusKey } from "./schedule-format.ts";

type CheckedSource = { source: ScheduledRecordBinding; offline: boolean };
export type RecordCheck = { plan: Schedule; sources: CheckedSource[] };

/** A plan and its source can change independently. Never infer their relationship from a name or instruction. */
export function recordChecks(
	watches: ReturnType<typeof useWatches>,
	plans?: readonly Schedule[],
	item?: ConnectorInstance,
): Map<string, RecordCheck> {
	const checks = new Map<string, RecordCheck>();
	if (!watches.isSuccess || watches.isPaused || watches.isPlaceholderData) return checks;
	const { recordBindings, schedules, connectors } = watches.data;
	if (!recordBindings?.length) return checks;
	const current = new Map((plans ?? schedules).map((plan) => [plan.id, plan]));
	for (const source of recordBindings) {
		const plan = current.get(source.scheduleId);
		if (
			!plan ||
			plan.archived ||
			plan.action !== "task" ||
			plan.kind === "once" ||
			plan.version !== source.scheduleVersion ||
			plan.goalId !== source.goalId
		)
			continue;
		if (
			item &&
			(item.connectorId !== source.connectorId ||
				item.deviceId !== source.deviceId ||
				item.id !== source.connectionId ||
				item.revision !== source.revision)
		)
			continue;
		const device = connectors.find((row) => row.connectorId === source.connectorId && row.deviceId === source.deviceId);
		const check: RecordCheck = checks.get(plan.id) ?? { plan, sources: [] };
		check.sources.push({ source, offline: device?.online === false });
		checks.set(plan.id, check);
	}
	return checks;
}

function receipt({ source, offline }: CheckedSource, t: TFunction) {
	return offline
		? t("tasks.watchOffline")
		: source.pollFailed
			? t("tasks.importFailed")
			: sourceSyncFailed(source.sourceFailedAt, source.sourceSyncedAt)
				? t("tasks.syncIncomplete")
				: !source.baselineReady
					? t("tasks.importWaiting")
					: source.historyPending
						? t("connectors.customDetails.historyPending")
						: null;
}

export function checkSummary({ plan, sources }: RecordCheck, t: TFunction) {
	const paused = planStatusKey(plan.status);
	const at = describePlan(plan, t);
	const source = sources.map((entry) => entry.source.name).join(" / ");
	const title = paused ? [at, source, t(paused)].join(" · ") : t("tasks.recordCheck", { at, source });
	const result = plan.lastResult && t(`tasks.recordCheckResult.${plan.lastResult}`);
	const progress = sources.map((entry) => {
		const status = receipt(entry, t);
		return status && sources.length > 1 ? [entry.source.name, status].join(" · ") : status;
	});
	const status = [result, ...progress].filter(Boolean).join(" · ");
	const reportOnly = sources.every(({ source }) => source.reportOnly === true);
	return {
		title,
		status,
		progress: progress.filter(Boolean).join(" · "),
		result,
		reportOnly,
		link: !plan.instruction
			? t("tasks.scheduleDetails")
			: t(reportOnly ? "tasks.viewReportCriteria" : "tasks.viewPlanInstructions"),
	};
}
