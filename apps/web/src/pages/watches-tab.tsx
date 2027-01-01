import type { ConnectorWatchItem, Goal, Schedule } from "@yonder/protocol";
import { Button, ConnectorArtwork, EmptyState, ListGroup, ListRow, TaskIcon } from "@yonder/ui-components";
import { ApiError, useGoals, useSchedules, useWatches } from "@yonder/ui-data";
import { TabIcon, useSidePanel } from "@yonder/ui-shell";
import type { TFunction } from "i18next";
import { CircleAlert } from "lucide-react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProductLinkContext } from "../app/product-links.ts";
import { ConnectorFollowUps } from "../features/me/connectors/connector-follow-ups.tsx";
import { connectorKey } from "../features/me/connectors/connector-groups.ts";
import { DeviceText } from "../features/shared/device-reference.tsx";
import { WatchPaused } from "./connector-intake-card.tsx";
import { GoalPanel } from "./goal-panel.tsx";
import { useMinute } from "./memory/memory-format.ts";
import { relativeTime } from "./memory/memory-who.ts";
import { describePlan, orderPlans, resultWord } from "./schedule-format.ts";
import { SchedulePanel } from "./schedule-panel.tsx";
import { checkSummary, type RecordCheck, recordChecks } from "./watch-records.ts";
import { watchFacts } from "./watch-subtitle.ts";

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

function isEnded(goal: Goal) {
	return goal.state === "achieved" || goal.state === "stopped";
}

function lastUpdate(item: Goal | Schedule) {
	return "state" in item ? item.changedAt : item.lastRunAt;
}

export function WatchesTab({
	onOpenItem,
	onManage,
	ended = false,
	onRestore,
}: {
	onOpenItem: OpenItem;
	onManage: () => void;
	ended?: boolean;
	onRestore?: (ended: boolean) => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.language;
	const watches = useWatches(true, { livePlans: true });
	const tracked = useGoals();
	const schedules = useSchedules();
	const side = useSidePanel();
	const list = useRef<HTMLDivElement>(null);
	const manageButton = useRef<HTMLButtonElement>(null);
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
				const target = next?.isConnected ? next : previous?.isConnected ? previous : (manageButton.current ?? parent);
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
				icon: <TaskIcon title={plan.title} variant="line" />,
				content: <SchedulePanel scheduleId={plan.id} onDeleted={afterDeletion(opener)} />,
			}),
		[side, afterDeletion],
	);
	const openGoal = useCallback(
		(goal: Goal, opener?: HTMLButtonElement) =>
			side.open({
				key: `status-goal:${goal.id}`,
				title: goal.title,
				icon: <TaskIcon title={goal.title} variant="line" />,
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
			onRestore?.(isEnded(goal));
			openGoal(goal);
		} else if (origin.kind === "schedule") {
			const plan = planRows?.find((item) => item.id === origin.id);
			if (!plan) return;
			restored.current = key;
			onRestore?.(plan.status === "ended");
			openPlan(plan);
		}
	}, [origin, goalRows, planRows, openPlan, openGoal, onRestore]);
	const now = useMinute();
	const failed =
		!!denied ||
		(tracked.isError && !tracked.data) ||
		(watches.isError && !watches.data) ||
		(schedules.isError && !schedules.data);
	const loading =
		!denied &&
		((watches.isLoading && !watches.data) ||
			(tracked.isLoading && !tracked.data && (ended || !snapshot?.goals?.length)) ||
			(schedules.isLoading && !schedules.data && (ended || !snapshot?.schedules?.length)));
	if (loading)
		return (
			<ListGroup>
				<li className="p-[var(--spacing-4)] text-caption text-[var(--color-text-secondary)]">{t("app.loading")}</li>
			</ListGroup>
		);
	const connectors = watchedSources(snapshot?.connectors);
	const checks = recordChecks(watches, planRows ?? []);
	const goals =
		goalRows?.filter((g) => !g.system && (ended ? isEnded(g) : g.state === "active" || g.state === "paused")) ?? [];
	const independent = planRows?.filter((plan) => !goals.some((g) => g.id === plan.goalId)) ?? [];
	const plans = ended
		? independent.filter((plan) => !plan.archived && plan.status === "ended")
		: orderPlans(independent, { mode: "list" }).map(({ plan }) => plan);
	const history = ended
		? [...goals, ...plans].sort((a, b) => (lastUpdate(b) ?? "").localeCompare(lastUpdate(a) ?? ""))
		: [];
	const row = (item: Goal | Schedule) => {
		const goal = "state" in item;
		const check = goal ? undefined : checks.get(item.id);
		const state = goal ? item.state : item.status;
		const at = lastUpdate(item);
		const summary = () => {
			if (ended) {
				const time = at && Number.isFinite(Date.parse(at)) ? relativeTime(at, now, locale, t("memory.justNow")) : null;
				const result = goal
					? t(`tasks.goalState.${item.state}`)
					: item.lastResult
						? resultWord(item.lastResult, t, item.action)
						: t("tasks.planEnded");
				return [time, result, goal && item.progress !== item.title && item.progress].filter(Boolean).join(" · ");
			}
			if (goal)
				return (
					checkSubtitle(
						[...checks.values()].filter(({ plan }) => plan.goalId === item.id),
						t,
					) ??
					(item.progress || (item.outcome !== item.title && item.outcome))
				);
			return check ? checkSubtitle([check], t) : describePlan(item, t);
		};
		const text = summary();
		return (
			<ListRow
				key={item.id}
				wrapTitle
				title={
					<WatchTitle
						title={item.title}
						paused={state === "paused"}
						warning={goal || ended || check ? null : planWarning(item, t)}
					/>
				}
				subtitle={
					typeof text === "string" && text ? (
						<span className="line-clamp-2 whitespace-normal wrap-anywhere">{text}</span>
					) : (
						text
					)
				}
				leading={<TaskIcon title={item.title} variant="line" />}
				chevron
				data-watch-row
				onClick={(event) => (goal ? openGoal(item, event.currentTarget) : openPlan(item, event.currentTarget))}
			/>
		);
	};

	const manage = (
		<Button
			ref={manageButton}
			size="sm"
			variant="link"
			className="text-[var(--color-text-tertiary)]! enabled:hover:text-[var(--color-text-primary)]!"
			onClick={onManage}
			aria-label={t("tasks.manageSources")}
		>
			{t(connectors.size ? "connectors.manage" : "tasks.manageSources")}
		</Button>
	);
	return (
		<div ref={list} key={side.resourceScope} tabIndex={-1} className="flex flex-col py-[var(--spacing-3)]">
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
							void tracked.refetch();
							void schedules.refetch();
						}}
					>
						{t("app.retry")}
					</Button>
				</p>
			) : null}
			{ended ? (
				history.length ? (
					<ListGroup>{history.map(row)}</ListGroup>
				) : (
					!failed && <EmptyState icon={<TabIcon tab="tasks" />} title={t("tasks.watchEndedEmpty")} />
				)
			) : (
				<>
					{!failed && <ConnectorFollowUps />}
					{goals.length ? <ListGroup>{goals.map(row)}</ListGroup> : null}
					{plans.length ? <ListGroup title={t("tasks.watchSchedules")}>{plans.map(row)}</ListGroup> : null}
					{connectors.size ? (
						<ListGroup
							title={
								<span className="flex items-center justify-between">
									{t("tasks.watchConnectors")}
									{manage}
								</span>
							}
						>
							{[...connectors.values()].map((row) => {
								const source = connectorKey(row.connectorId);
								const facts = watchFacts(row, now, locale, t);
								const device = [row.deviceName, facts.device].filter(Boolean).join(" · ");
								return (
									<ListRow
										key={row.connectorId}
										wrapTitle
										title={
											<WatchTitle
												title={source ? t(`connectors.${source}.name`) : row.name || row.connectorId}
												paused={row.status === "paused"}
											/>
										}
										leading={<ConnectorArtwork id={row.connectorId} brand={row.brand} size={26} />}
										subtitle={
											<span className="mt-[var(--spacing-1)] flex flex-wrap items-baseline gap-x-[var(--spacing-2)] gap-y-[var(--spacing-1)] whitespace-normal wrap-anywhere">
												{device ? (
													<span className="text-[var(--color-text-secondary)]">
														<DeviceText embedded name={row.deviceName} text={device} deviceId={row.deviceId} />
													</span>
												) : null}
												{row.status === "idle" ? <span>{facts.state}</span> : null}
												{facts.checked ? <span>{facts.checked}</span> : null}
												{facts.result ? <span>{facts.result}</span> : null}
											</span>
										}
										chevron
										onClick={() => onOpenItem(row.sessionId)}
									/>
								);
							})}
						</ListGroup>
					) : !failed && !plans.length && !goals.length ? (
						<EmptyState
							className="animate-none!"
							icon={<TabIcon tab="tasks" />}
							title={t("tasks.watchEmpty")}
							action={manage}
						/>
					) : (
						<div className="mt-[var(--spacing-3)] self-center">{manage}</div>
					)}
				</>
			)}
		</div>
	);
}

function checkSubtitle(checks: RecordCheck[], t: TFunction) {
	if (!checks.length) return null;
	return (
		<span className="whitespace-normal wrap-anywhere">
			{checks.map((check) => {
				const { title, status } = checkSummary(check, t);
				return (
					<span key={check.plan.id} className="block text-balance">
						{title}
						{status && <span className="block">{status}</span>}
					</span>
				);
			})}
		</span>
	);
}

function planWarning(plan: Schedule, t: TFunction) {
	if (plan.status === "missed") return t("tasks.resultMissed");
	if (plan.lastResult === "failed") return t("tasks.watchRunFailed");
	return null;
}

function WatchTitle({ title, paused, warning }: { title: string; paused: boolean; warning?: string | null }) {
	return (
		<span className="flex flex-wrap items-center justify-between gap-x-[var(--spacing-2)] gap-y-[var(--spacing-1)]">
			<span className="line-clamp-2 min-w-0 font-medium wrap-anywhere">{title}</span>
			{paused ? (
				<WatchPaused />
			) : warning ? (
				<span className="inline-flex items-center gap-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
					<CircleAlert aria-hidden className="size-[var(--icon-sm)] shrink-0" />
					{warning}
				</span>
			) : null}
		</span>
	);
}
