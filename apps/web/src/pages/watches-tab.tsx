import type { ConnectorWatchItem, Goal, Schedule } from "@yonder/protocol";
import { Button, EmptyState, ListGroup, ListRow } from "@yonder/ui-components";
import { ApiError, useWatches } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import type { TFunction } from "i18next";
import { CalendarClock, NotebookPen, Target } from "lucide-react";
import { useTranslation } from "react-i18next";
import { connectorPresentation } from "../features/me/connectors/connector-card.tsx";
import { GoalPanel } from "./goal-panel.tsx";
import { useMinute } from "./memory/memory-format.ts";
import { relativeTime } from "./memory/memory-who.ts";
import { SchedulePanel } from "./schedule-panel.tsx";

/** A goal still in play; a finished one is folded away by the goals page itself. */
const LIVE = new Set<Goal["state"]>(["active", "paused"]);

type OpenItem = (id: string) => void;

export function WatchesTab({ onOpenItem }: { onOpenItem: OpenItem }) {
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
	const connectors = new Map(
		watches.data?.connectors?.map((row) => [JSON.stringify([row.connectorId, row.deviceId ?? row.deviceName]), row]),
	);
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
			{connectors.size ? (
				<ListGroup title={t("tasks.watchConnectors")}>
					{[...connectors].map(([key, connector]) => (
						<ConnectorRow key={key} connector={connector} now={now} onOpenItem={onOpenItem} />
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
			{!connectors.size && !plans.length && !goals.length && !failed ? (
				<ListGroup>
					<EmptyState as="li" icon={<NotebookPen />} title={t("tasks.watchEmpty")} />
				</ListGroup>
			) : null}
		</div>
	);
}

function ConnectorRow({
	connector,
	now,
	onOpenItem,
}: {
	connector: ConnectorWatchItem;
	now: Date;
	onOpenItem: OpenItem;
}) {
	const { t, i18n } = useTranslation();
	const { connectorId, deviceName, sessionId, status, lastCheckedAt, lastCheckOutcome } = connector;
	const source = connectorPresentation[connectorId as keyof typeof connectorPresentation];
	const title = source ? t(`connectors.${source.key}.name`) : connector.name || connectorId;
	const Icon = source?.Icon ?? NotebookPen;
	const icon = <Icon size={ICON_SIZE.sm} aria-hidden />;
	const subtitle = () => {
		if (!connector.online || status === "paused" || lastCheckOutcome === "device_offline")
			return deviceName ? t("tasks.watchOfflineWithDevice", { device: deviceName }) : t("tasks.watchPaused");
		const device = (when: string) =>
			deviceName ? t("tasks.watchCheckedWithDevice", { device: deviceName, when }) : when;
		if (status === "syncing") return device(t("tasks.watchSyncing"));
		if (status === "idle") return device(t("tasks.watchIdle"));
		if (!lastCheckedAt || !Number.isFinite(Date.parse(lastCheckedAt)) || !lastCheckOutcome)
			return device(t("tasks.watchUnchecked"));
		const when = relativeTime(lastCheckedAt, now, i18n.language, t("memory.justNow"));
		const result =
			lastCheckOutcome === "enqueued"
				? t("tasks.watchEnqueued", { count: connector.lastCheckCount })
				: t(lastCheckOutcome === "error" ? "tasks.watchFailed" : "tasks.watchQuiet");
		return device([result, when].filter(Boolean).join(" · "));
	};
	if (sessionId)
		return <ListRow title={title} leading={icon} subtitle={subtitle()} chevron onClick={() => onOpenItem(sessionId)} />;
	return (
		<li className="flex min-h-[var(--row-height)] items-center gap-[var(--spacing-3)] border-b border-dashed border-[var(--color-border)] px-[var(--spacing-4)] py-[var(--spacing-2)] last:border-b-0">
			<span className="icons-sm shrink-0">{icon}</span>
			<span className="flex min-w-0 flex-col">
				<span className="truncate text-body">{title}</span>
				<span className="truncate text-caption text-[var(--color-text-tertiary)]">{subtitle()}</span>
			</span>
		</li>
	);
}

/** A plan's one line: when it runs next, and how the last pass ended. */
function planSubtitle(plan: Schedule, now: Date, locale: string, t: TFunction) {
	const next = plan.nextRunAt ? new Date(plan.nextRunAt) : null;
	if (!next || Number.isNaN(next.getTime())) return plan.status === "paused" ? t("tasks.goalPaused") : undefined;
	const when = relativeTime(next.toISOString(), now, locale, t("memory.justNow"));
	return t("tasks.nextRun", { at: when });
}
