import type { ConnectorWatchItem, Goal, Schedule } from "@yonder/protocol";
import { Button, EmptyState, ListGroup, ListRow } from "@yonder/ui-components";
import { ApiError, useGoals, useSchedules, useWatches } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import type { TFunction } from "i18next";
import { NotebookPen } from "lucide-react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProductLinkContext } from "../app/product-links.ts";
import { ConnectorArtwork } from "../features/me/connectors/connector-artwork.tsx";
import { connectorKey } from "../features/me/connectors/connector-groups.ts";
import { GoalPanel } from "./goal-panel.tsx";
import { useMinute } from "./memory/memory-format.ts";
import { relativeTime } from "./memory/memory-who.ts";
import { describePlan, orderPlans } from "./schedule-format.ts";
import { SchedulePanel } from "./schedule-panel.tsx";
import { TaskIcon } from "./task-icon.tsx";

type OpenItem = (id: string) => void;

// A failed retry must not bring back the cached response that was just denied.
function useDenied(query: { error: unknown; isSuccess: boolean; isPlaceholderData: boolean }, scope?: string) {
	const [blocked, setBlocked] = useState<{ scope: string | undefined; error: ApiError }>();
	const denied =
		query.error instanceof ApiError && [401, 403, 404].includes(query.error.status) ? query.error : undefined;
	if (denied && (blocked?.error.status !== denied.status || blocked.scope !== scope))
		setBlocked({ scope, error: denied });
	const reset = blocked?.scope !== scope || (query.isSuccess && !query.isPlaceholderData);
	if (blocked && !denied && reset) setBlocked(undefined);
	return denied ?? (reset ? undefined : blocked?.error);
}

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
	const tracked = useGoals();
	const schedules = useSchedules();
	const side = useSidePanel();
	const list = useRef<HTMLDivElement>(null);
	const imports = useRef<HTMLSpanElement>(null);
	const afterDeletion = useCallback((opener?: HTMLButtonElement) => {
		const parent = list.current;
		const rows = Array.from(parent?.querySelectorAll<HTMLButtonElement>("[data-watch-row]") ?? []);
		const index = opener ? rows.indexOf(opener) : -1;
		const next = index >= 0 ? rows[index + 1] : null;
		const previous = rows[index - 1];
		return () => {
			// Let the shell close the panel and try its normal opener restoration first.
			requestAnimationFrame(() => {
				if (!parent?.isConnected || parent.closest("[inert], [hidden], [aria-hidden=true]")) return;
				if (document.activeElement !== document.body && document.activeElement !== opener) return;
				const target = next?.isConnected ? next : previous?.isConnected ? previous : imports.current;
				target?.focus({ preventScroll: true });
			});
		};
	}, []);
	const openPlan = useCallback(
		(plan: Schedule, opener?: HTMLButtonElement) =>
			side.open({
				key: `schedule:${plan.id}`,
				title: plan.title,
				fillWorkspace: true,
				icon: <TaskIcon title={plan.title} variant="soft" />,
				content: <SchedulePanel scheduleId={plan.id} onDeleted={afterDeletion(opener)} />,
			}),
		[side, afterDeletion],
	);
	const openGoal = useCallback(
		(goal: Goal, opener?: HTMLButtonElement) =>
			side.open({
				key: `status-goal:${goal.id}`,
				title: goal.title,
				icon: <TaskIcon title={goal.title} variant="soft" />,
				fillWorkspace: true,
				content: <GoalPanel goalId={goal.id} onDeleted={afterDeletion(opener)} />,
			}),
		[side, afterDeletion],
	);
	const watchesDenied = useDenied(watches, side.resourceScope);
	const goalsDenied = useDenied(tracked, side.resourceScope);
	const plansDenied = useDenied(schedules, side.resourceScope);
	const denied = watchesDenied ?? goalsDenied ?? plansDenied;
	const snapshot = watchesDenied || watches.isPlaceholderData ? undefined : watches.data;
	const goalRows =
		watchesDenied || goalsDenied || tracked.isPlaceholderData ? undefined : (tracked.data?.items ?? snapshot?.goals);
	const availablePlans =
		watchesDenied || plansDenied || schedules.isPlaceholderData
			? undefined
			: (schedules.data?.items ?? snapshot?.schedules);
	const planRows = goalsDenied ? availablePlans?.filter((plan) => !plan.goalId) : availablePlans;
	const origin = useContext(ProductLinkContext)?.restoreWatch;
	const restored = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!origin) {
			restored.current = undefined;
			return;
		}
		const key = `${origin.kind}:${origin.id}`;
		if (restored.current === key) return;
		if (origin.kind === "goal") {
			const goal = goalRows?.find((item) => item.id === origin.id && !item.system && item.state !== "proposed");
			if (!goal) return;
			restored.current = key;
			openGoal(goal);
		} else if (origin.kind === "schedule") {
			const plan = planRows?.find((item) => item.id === origin.id);
			if (!plan) return;
			restored.current = key;
			openPlan(plan);
		}
	}, [origin, goalRows, planRows, openPlan, openGoal]);
	const now = useMinute();
	if (
		!denied &&
		((watches.isLoading && !watches.data) || (schedules.isLoading && !schedules.data && !snapshot?.schedules?.length))
	)
		return (
			<ListGroup>
				<li className="p-[var(--spacing-4)] text-caption text-[var(--color-text-secondary)]">{t("app.loading")}</li>
			</ListGroup>
		);
	const failed = !!denied || (watches.isError && !watches.data) || (schedules.isError && !schedules.data);
	const connectors = watchedSources(snapshot?.connectors);
	const goals = goalRows?.filter((g) => !g.system && (g.state === "active" || g.state === "paused")) ?? [];
	const plans = orderPlans(planRows ?? [], { mode: "list" }).filter(
		({ plan }) => !goals.some((g) => g.id === plan.goalId),
	);

	return (
		<div ref={list} key={side.resourceScope} className="flex flex-col gap-[var(--spacing-4)] py-[var(--spacing-3)]">
			{failed ? (
				<p
					role="alert"
					className="flex items-center gap-[var(--spacing-2)] px-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
				>
					{denied
						? t(denied.messageKey)
						: watches.error instanceof ApiError
							? t(watches.error.messageKey)
							: t("app.loadFailed")}
					<Button
						variant="link"
						size="sm"
						onClick={() => {
							void watches.refetch();
							if (denied) void tracked.refetch();
							void schedules.refetch();
						}}
					>
						{t("app.retry")}
					</Button>
				</p>
			) : null}
			{goals.length ? (
				<ListGroup>
					{goals.map((goal) => (
						<ListRow
							key={goal.id}
							leading={<TaskIcon title={goal.title} variant="soft" />}
							title={goal.title}
							subtitle={
								<span className="line-clamp-2 whitespace-normal wrap-anywhere">
									{[goal.state === "paused" ? t("tasks.paused") : null, goal.progress || goal.outcome]
										.filter(Boolean)
										.join(" · ")}
								</span>
							}
							chevron
							data-watch-row
							onClick={(event) => openGoal(goal, event.currentTarget)}
						/>
					))}
				</ListGroup>
			) : null}
			{plans.length ? (
				<ListGroup title={t("tasks.watchSchedules")}>
					{plans.map(({ plan }) => (
						<ListRow
							key={plan.id}
							wrapTitle
							title={<span className="line-clamp-2 wrap-anywhere">{plan.title}</span>}
							subtitle={<span className="whitespace-normal wrap-anywhere">{planSubtitle(plan, t)}</span>}
							leading={<TaskIcon title={plan.title} variant="soft" />}
							chevron
							data-watch-row
							onClick={(event) => openPlan(plan, event.currentTarget)}
						/>
					))}
				</ListGroup>
			) : null}
			<ListGroup
				title={
					<span className="flex items-center justify-between">
						<span ref={imports} tabIndex={-1}>
							{t("tasks.watchConnectors")}
						</span>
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
				{!connectors.size && !failed && !plans.length && !goals.length ? (
					<EmptyState as="li" icon={<NotebookPen />} title={t("tasks.watchEmpty")} />
				) : null}
			</ListGroup>
		</div>
	);
}

function watchSubtitle(row: ConnectorWatchItem, now: Date, locale: string, t: TFunction) {
	const { status, deviceName, lastCheckedAt, lastCheckOutcome } = row;
	if (!row.online) {
		const checked =
			lastCheckedAt && Number.isFinite(Date.parse(lastCheckedAt))
				? relativeTime(lastCheckedAt, now, locale, t("memory.justNow"))
				: null;
		return [t("tasks.watchOffline"), deviceName, checked].filter(Boolean).join(" · ");
	}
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

function planSubtitle(plan: Schedule, t: TFunction) {
	const cadence = describePlan(plan, t);
	if (plan.status === "paused") return [t("tasks.paused"), cadence].join(" · ");
	if (plan.status === "missed") return [t("tasks.resultMissed"), cadence].join(" · ");
	if (plan.lastResult === "failed") return [t("tasks.watchRunFailed"), cadence].join(" · ");
	return cadence;
}
