import type { ConnectorWatchItem, Goal, Schedule } from "@yonder/protocol";
import { Button, EmptyState, ListGroup, ListRow } from "@yonder/ui-components";
import { ApiError, useWatches } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import type { TFunction } from "i18next";
import { CalendarClock, NotebookPen, Target } from "lucide-react";
import { useTranslation } from "react-i18next";
import { GoalPanel } from "./goal-panel.tsx";
import { useMinute } from "./memory/memory-format.ts";
import { relativeTime } from "./memory/memory-who.ts";
import { SchedulePanel } from "./schedule-panel.tsx";

/** A goal still in play; a finished one is folded away by the goals page itself. */
const LIVE = new Set<Goal["state"]>(["active", "paused"]);

/**
 * 「关注」 (tasks-redesign SPEC §3.2): what keeps running in the background — the connectors watching
 * a source, the plans on their own schedule, and the goals still being followed. Nothing here raises
 * a red dot; a row says its quiet state in one line and opens in the side panel.
 */
export function WatchesTab() {
	const { t, i18n } = useTranslation();
	const locale = i18n.language;
	const watches = useWatches();
	const side = useSidePanel();
	const now = useMinute();
	if (watches.isLoading && !watches.data)
		return (
			<ListGroup>
				<li className="p-[var(--spacing-4)] text-caption text-[var(--color-text-secondary)]">{t("app.loading")}</li>
			</ListGroup>
		);
	const failed = watches.isError && !watches.data;
	const connectors = watches.data?.connectors ?? [];
	const plans = (watches.data?.schedules ?? []).filter((plan) => !plan.archived);
	const goals = (watches.data?.goals ?? []).filter((goal) => LIVE.has(goal.state));
	const openGoal = (goal: Goal) =>
		side.open({
			key: `goal:${goal.id}`,
			title: goal.title,
			fillWorkspace: true,
			icon: <Target size={ICON_SIZE.sm} aria-hidden="true" />,
			content: <GoalPanel goalId={goal.id} />,
		});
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
					<Button variant="link" size="sm" onClick={() => void watches.refetch()}>
						{t("app.retry")}
					</Button>
				</p>
			) : null}
			{connectors.length ? (
				<ListGroup title={t("tasks.watchConnectors")}>
					{connectors.map((connector) => (
						<ConnectorRow key={connector.connectorId} connector={connector} now={now} />
					))}
				</ListGroup>
			) : null}
			{plans.length ? (
				<ListGroup title={t("tasks.watchSchedules")}>
					{plans.map((plan) => (
						<ListRow
							key={plan.id}
							title={plan.title}
							subtitle={planSubtitle(plan, now, locale, t)}
							leading={<CalendarClock size={ICON_SIZE.sm} aria-hidden="true" />}
							onClick={() => openPlan(plan)}
						/>
					))}
				</ListGroup>
			) : null}
			{goals.length ? (
				<ListGroup title={t("tasks.watchGoals")}>
					{goals.map((goal) => (
						<ListRow
							key={goal.id}
							title={goal.title}
							subtitle={goal.state === "paused" ? t("tasks.paused") : undefined}
							leading={<Target size={ICON_SIZE.sm} aria-hidden="true" />}
							onClick={() => openGoal(goal)}
						/>
					))}
				</ListGroup>
			) : null}
			{!connectors.length && !plans.length && !goals.length && !failed ? (
				<ListGroup>
					<EmptyState as="li" icon={<NotebookPen size={24} strokeWidth={1.6} />} title={t("tasks.watchEmpty")} />
				</ListGroup>
			) : null}
		</div>
	);
}

/** One watched connector: what it last saw, in the owner's words, with its device when it is another's. */
function ConnectorRow({ connector, now }: { connector: ConnectorWatchItem; now: Date }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.language;
	const when = connector.lastCheckedAt ? relativeTime(connector.lastCheckedAt, now, locale, t("memory.justNow")) : null;
	const offline = connector.status === "paused" || !connector.online;
	const body = offline
		? connector.deviceName
			? t("tasks.watchOfflineWithDevice", { device: connector.deviceName })
			: t("tasks.watchPaused")
		: connector.status === "syncing"
			? t("tasks.watchSyncing")
			: connector.status === "idle"
				? t("tasks.watchIdle")
				: connector.lastCheckOutcome === "enqueued"
					? `${t("tasks.watchEnqueued", { count: connector.lastCheckCount })}${when ? ` · ${when}` : ""}`
					: `${t("tasks.watchQuiet")}${when ? ` · ${when}` : ""}`;
	return (
		<ListRow
			title={connectorLabel(connector.connectorId, t)}
			subtitle={body}
			leading={<NotebookPen size={ICON_SIZE.sm} aria-hidden="true" />}
		/>
	);
}

/** A plan's one line: when it runs next, and how the last pass ended. */
function planSubtitle(plan: Schedule, now: Date, locale: string, t: TFunction) {
	const next = plan.nextRunAt ? new Date(plan.nextRunAt) : null;
	if (!next || Number.isNaN(next.getTime())) return plan.status === "paused" ? t("tasks.goalPaused") : undefined;
	const when = relativeTime(next.toISOString(), now, locale, t("memory.justNow"));
	return t("tasks.nextRun", { at: when });
}

/** A connector's name in the reader's language, falling back to its own id. */
function connectorLabel(connectorId: string, t: TFunction): string {
	const known = t(`connectors.name.${connectorId}`);
	return known === `connectors.name.${connectorId}` ? connectorId : known;
}
