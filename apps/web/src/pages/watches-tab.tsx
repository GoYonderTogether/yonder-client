import type { ConnectorWatchItem, Schedule } from "@yonder/protocol";
import { Button, EmptyState, ListGroup, ListRow } from "@yonder/ui-components";
import { ApiError, useSchedules, useWatches } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import type { TFunction } from "i18next";
import { Bell, CalendarClock, NotebookPen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ConnectorArtwork } from "../features/me/connectors/connector-artwork.tsx";
import { connectorKey } from "../features/me/connectors/connector-groups.ts";
import { useMinute } from "./memory/memory-format.ts";
import { relativeTime } from "./memory/memory-who.ts";
import { describePlan } from "./schedule-format.ts";
import { SchedulePanel } from "./schedule-panel.tsx";

type OpenItem = (id: string) => void;

// Older responses also contain ordinary grants, one per device. Only an intake
// session has a history to open. Prefer a dated check over a bare grant.
function watchedSources(rows: ConnectorWatchItem[] = []) {
	const sources = new Map<string, ConnectorWatchItem & { sessionId: string }>();
	for (const row of rows) {
		if (!row.sessionId) continue;
		const current = sources.get(row.connectorId);
		if (
			!current ||
			(row.lastCheckedAt ?? "") > (current.lastCheckedAt ?? "") ||
			(row.lastCheckedAt === current.lastCheckedAt && row.online && !current.online)
		)
			sources.set(row.connectorId, { ...row, sessionId: row.sessionId });
	}
	return sources;
}

export function WatchesTab({ onOpenItem, onManage }: { onOpenItem: OpenItem; onManage: () => void }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.language;
	const watches = useWatches();
	const schedules = useSchedules();
	const side = useSidePanel();
	const now = useMinute();
	if (
		(watches.isLoading && !watches.data) ||
		(schedules.isLoading && !schedules.data && !watches.data?.schedules?.length)
	)
		return (
			<ListGroup>
				<li className="p-[var(--spacing-4)] text-caption text-[var(--color-text-secondary)]">{t("app.loading")}</li>
			</ListGroup>
		);
	const failed = (watches.isError && !watches.data) || (schedules.isError && !schedules.data);
	const connectors = watchedSources(watches.data?.connectors);
	const plans = (schedules.data?.items ?? watches.data?.schedules ?? [])
		.filter((plan) => !plan.archived && plan.status !== "ended")
		.sort((left, right) => dueAt(left) - dueAt(right));
	const openPlan = (plan: Schedule) =>
		side.open({
			key: `schedule:${plan.id}`,
			title: plan.title,
			fillWorkspace: true,
			icon: <CalendarClock size={ICON_SIZE.sm} aria-hidden="true" />,
			content: <SchedulePanel scheduleId={plan.id} />,
		});
	return (
		<div className="flex flex-col gap-[var(--spacing-4)] py-[var(--spacing-3)]">
			{failed ? (
				<p
					role="alert"
					className="flex items-center gap-[var(--spacing-2)] px-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
				>
					{watches.error instanceof ApiError ? t(watches.error.messageKey) : t("app.loadFailed")}
					<Button
						variant="link"
						size="sm"
						onClick={() => {
							void watches.refetch();
							void schedules.refetch();
						}}
					>
						{t("app.retry")}
					</Button>
				</p>
			) : null}
			{plans.length ? (
				<ListGroup title={t("tasks.watchSchedules")}>
					{plans.map((plan) => (
						<ListRow
							key={plan.id}
							wrapTitle
							title={<span className="line-clamp-2 wrap-anywhere">{plan.title}</span>}
							subtitle={<span className="whitespace-normal wrap-anywhere">{planSubtitle(plan, now, locale, t)}</span>}
							leading={
								plan.action === "reminder" ? (
									<Bell size={ICON_SIZE.sm} aria-hidden />
								) : (
									<CalendarClock size={ICON_SIZE.sm} aria-hidden />
								)
							}
							chevron
							onClick={() => openPlan(plan)}
						/>
					))}
				</ListGroup>
			) : null}
			<ListGroup
				title={
					<span className="flex items-center justify-between">
						<span>{t("tasks.watchConnectors")}</span>
						<Button size="sm" variant="link" onClick={onManage} aria-label={t("tasks.manageSources")}>
							{t("connectors.manage")}
						</Button>
					</span>
				}
			>
				{[...connectors.values()].map((row) => {
					const source = connectorKey(row.connectorId);
					return (
						<ListRow
							key={row.connectorId}
							title={source ? t(`connectors.${source}.name`) : row.name || row.connectorId}
							leading={
								<ConnectorArtwork id={row.connectorId} brand={row.connectorId.replace(/^custom:/, "")} size={26} />
							}
							subtitle={<span className="whitespace-normal wrap-anywhere">{watchSubtitle(row, now, locale, t)}</span>}
							chevron
							onClick={() => onOpenItem(row.sessionId)}
						/>
					);
				})}
				{!connectors.size && !failed ? (
					<EmptyState as="li" icon={<NotebookPen />} title={t(plans.length ? "tasks.noSources" : "tasks.watchEmpty")} />
				) : null}
			</ListGroup>
		</div>
	);
}

function watchSubtitle(row: ConnectorWatchItem, now: Date, locale: string, t: TFunction) {
	const { status, deviceName, lastCheckedAt, lastCheckOutcome } = row;
	if (!row.online) return [t("tasks.watchOffline"), deviceName].filter(Boolean).join(" · ");
	if (status === "paused") return [t("tasks.paused"), deviceName].filter(Boolean).join(" · ");
	if (status === "idle") return t("tasks.watchIdle");
	if (!lastCheckedAt || !Number.isFinite(Date.parse(lastCheckedAt))) return t("tasks.watchUnchecked");
	if (!lastCheckOutcome) return t(row.lastCheckCount > 0 ? "tasks.watchPending" : "tasks.watchUnchecked");
	const when = relativeTime(lastCheckedAt, now, locale, t("memory.justNow"));
	const result = {
		no_change: "tasks.watchQuiet",
		error: "tasks.watchFailed",
		enqueued: "tasks.watchEnqueued",
		device_offline: "tasks.watchUnavailable",
	} as const;
	return [t(result[lastCheckOutcome]), when].join(" · ");
}

function dueAt(plan: Schedule) {
	return plan.status === "active" && plan.nextRunAt ? Date.parse(plan.nextRunAt) : Infinity;
}

function planSubtitle(plan: Schedule, now: Date, locale: string, t: TFunction) {
	const cadence = describePlan(plan, t);
	if (plan.status === "paused") return [t("tasks.paused"), cadence].join(" · ");
	if (plan.status === "missed") return [t("tasks.resultMissed"), cadence].join(" · ");
	if (plan.lastResult === "failed") return [t("tasks.watchRunFailed"), cadence].join(" · ");
	const next = Date.parse(plan.nextRunAt ?? "");
	if (plan.kind === "once" || !Number.isFinite(next) || next <= now.getTime()) return cadence;
	const when = relativeTime(new Date(next).toISOString(), now, locale, t("tasks.watchSoon"));
	return [cadence, t("tasks.nextRun", { at: when })].join(" · ");
}
