import type { Goal, GoalAction, Schedule } from "@yonder/protocol";
import { IconButton, ListGroup, ListRow, Menu, TaskIcon } from "@yonder/ui-components";
import {
	ApiError,
	useChangeGoal,
	useGoals,
	useRemoveGoal,
	useSchedule,
	useSchedules,
	useWatches,
} from "@yonder/ui-data";
import { ConfirmDialog, SidePageActions, useSidePanel } from "@yonder/ui-shell";
import { Ellipsis } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAskMainBot } from "../app/ask-main-bot.tsx";
import { useWatchDetail, WatchUnavailable } from "../app/watch-detail.tsx";
import { ItemActionDialog } from "./item-action-dialog.tsx";
import { useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import { MessageContent } from "./message-content.tsx";
import { type ProgressItem, ProgressTimeline } from "./progress-timeline.tsx";
import { describePlan, planStatusKey } from "./schedule-format.ts";
import { SchedulePanel } from "./schedule-panel.tsx";
import { WatchSource } from "./watch-origin.tsx";
import { checkSummary, recordChecks } from "./watch-records.ts";

/**
 * One goal, opened from the goals tab: what it is for, where it stands, and the recurring check that
 * works on it. Meta Muse is the reference (2026-11-24): finishing a goal is one tap, changing it is
 * telling the main Bot (「编辑」 fills the draft), and deleting it asks once. Pause, resume, stop and
 * hand-off are the Bot's own tools, not app controls. A proposal is read-only until confirmed.
 */
export function GoalPanel({
	goalId,
	parentScheduleId,
	onDeleted,
}: {
	goalId: string;
	parentScheduleId?: string;
	onDeleted?: () => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const side = useSidePanel();
	const ask = useAskMainBot();
	const goals = useGoals();
	const schedules = useSchedules();
	const change = useChangeGoal();
	const remove = useRemoveGoal();
	const [deleting, setDeleting] = useState(false);
	const [renaming, setRenaming] = useState(false);
	const goal = goals.data?.items.find((item) => item.id === goalId);
	const refused = remove.error ?? change.error;
	const detail = useWatchDetail(goals, goal?.title, refused, onDeleted);
	const proposed = goal?.state === "proposed";
	const checks =
		schedules.isError || schedules.isPlaceholderData
			? undefined
			: schedules.data?.items.filter((plan) => plan.goalId === goalId && !plan.archived);
	const watches = useWatches(detail.ready && !proposed && !!checks?.length, { livePlans: true });
	const linked = recordChecks(watches, checks ?? []);
	const bound = linked.size > 0;
	const body = useRef<HTMLDivElement>(null);
	const openedPlan = useRef<string | null>(null);
	useLayoutEffect(() => {
		if (!detail.ready || !goal || proposed) {
			setDeleting(false);
			setRenaming(false);
			return;
		}
		// Rechecking access replaces the opener. Restore only the same plan if it still exists.
		if (openedPlan.current) {
			const rows = body.current?.querySelectorAll<HTMLButtonElement>("[data-linked-plan]");
			Array.from(rows ?? [])
				.find((row) => row.dataset.linkedPlan === openedPlan.current)
				?.focus({ preventScroll: true });
			openedPlan.current = null;
		}
	}, [detail.ready, goal, proposed]);
	if (!detail.ready || !goal || proposed)
		return (
			<WatchUnavailable
				detail={detail}
				proposed={proposed}
				retry={() => {
					void goals.refetch().then(() => {
						change.reset();
						remove.reset();
					});
				}}
			/>
		);
	// Ending a goal ends its plans on the server, so the schedule list is read again afterwards.
	const act = (action: GoalAction) =>
		change.mutate({ id: goal.id, action }, { onSuccess: () => void schedules.refetch() });
	const active = goal.state === "active";
	const failure = refused ? (refused instanceof ApiError ? t(refused.messageKey) : t("tasks.actionFailed")) : null;
	const busy = change.isPending || remove.isPending;
	const items = [
		...(active ? [{ id: "complete", label: t("tasks.goalAction.complete") }] : []),
		...(goal.state === "achieved" ? [{ id: "reopen", label: t("botStatus.reopenGoal") }] : []),
		{ id: "rename", label: t("tasks.itemRename") },
		{ id: "edit", label: t("app.edit") },
		{ id: "delete", label: t("tasks.delete"), tone: "danger" as const },
	];
	return (
		<div ref={body} className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-4)]">
			<div className="flex items-start justify-between gap-[var(--spacing-3)]">
				<div className="min-w-0 wrap-anywhere">
					<p className="text-caption text-[var(--color-text-secondary)]">{t(`tasks.goalState.${goal.state}`)}</p>
				</div>
				<SidePageActions placement="title">
					<Menu
						label={t("app.more")}
						align="end"
						items={items}
						onSelect={(id) => {
							if (id === "delete") return setDeleting(true);
							if (id === "rename") {
								remove.reset();
								return setRenaming(true);
							}
							if (id === "reopen") return act("reopen");
							if (id === "edit") return ask(t("tasks.presetGoalEdit", { title: goal.title }));
							if (id === "complete") act("complete");
						}}
						trigger={(props) => (
							<IconButton {...props} size="sm" aria-label={t("app.more")} disabled={busy}>
								<Ellipsis size={18} aria-hidden="true" />
							</IconButton>
						)}
					/>
				</SidePageActions>
			</div>
			{checks?.[0] ? (
				<LinkedUpdates key={goal.id} goal={goal} locale={locale} id={checks[0].id} bound={bound} />
			) : (
				<GoalUpdates key={goal.id} goal={goal} locale={locale} />
			)}
			{!bound && goal.progress && goal.outcome !== goal.progress && goal.outcome !== goal.title ? (
				<details className="text-caption text-[var(--color-text-secondary)]">
					<summary className="cursor-pointer">{t("tasks.watchDescription")}</summary>
					<p className="mt-[var(--spacing-2)] wrap-anywhere">{goal.outcome}</p>
				</details>
			) : null}
			{checks?.length ? (
				<ListGroup appearance="plain" title={t("tasks.watchSchedules")}>
					{checks.map((check) => {
						const binding = linked.get(check.id);
						const summary = binding && checkSummary(binding, t);
						return (
							<ListRow
								leading={<TaskIcon title={check.title} variant="soft" />}
								key={check.id}
								title={
									summary ? (
										<span className="block text-balance">{summary.title}</span>
									) : check.title === goal.title ? (
										describePlan(check, t)
									) : (
										check.title
									)
								}
								wrapTitle
								subtitle={
									summary ? (
										<span className="whitespace-normal wrap-anywhere">
											{summary.status && <span className="block text-balance">{summary.status}</span>}
											{summary.link}
										</span>
									) : (
										[
											check.title === goal.title ? null : describePlan(check, t),
											t(planStatusKey(check.status) ?? "tasks.scheduleActive"),
										]
											.filter(Boolean)
											.join(" · ")
									)
								}
								chevron
								data-linked-plan={check.id}
								onClick={() => {
									if (parentScheduleId === check.id) return side.back();
									openedPlan.current = check.id;
									side.push({
										key: `schedule:${check.id}`,
										title: check.title,
										icon: <TaskIcon title={check.title} variant="soft" />,
										content: <SchedulePanel scheduleId={check.id} fromGoal />,
									});
								}}
							/>
						);
					})}
				</ListGroup>
			) : null}
			{failure && !deleting && !renaming ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{failure}
				</p>
			) : null}
			{renaming ? (
				<ItemActionDialog
					initialTitle={goal.title}
					action="rename"
					upcoming={false}
					busy={busy}
					error={failure}
					onClose={() => {
						change.reset();
						setRenaming(false);
					}}
					onConfirm={async (title) => {
						if (title)
							await change
								.mutateAsync({ id: goal.id, action: "rename", title })
								.then(() => setRenaming(false))
								.catch(() => undefined);
					}}
				/>
			) : null}
			<ConfirmDialog
				open={deleting}
				title={t("tasks.delete")}
				body={goal.title}
				confirmLabel={t("tasks.delete")}
				cancelLabel={t("app.cancel")}
				closeLabel={t("app.close")}
				backLabel={t("app.back")}
				busy={remove.isPending}
				error={remove.error ? failure : null}
				onCancel={() => {
					if (remove.isPending) return;
					remove.reset();
					setDeleting(false);
				}}
				onConfirm={() => {
					if (remove.isPending) return;
					remove.mutate(goal.id, {
						onSuccess: () => {
							setDeleting(false);
							detail.deleted();
						},
					});
				}}
			/>
		</div>
	);
}

type UpdateProps = { goal: Goal; locale: string; bound?: boolean };
function LinkedUpdates({ goal, locale, id, bound }: UpdateProps & { id: string }) {
	const plan = useSchedule(id);
	const history = !plan.isError && plan.data?.goalId === goal.id ? plan.data.progressHistory : undefined;
	return <GoalUpdates goal={goal} locale={locale} history={history} bound={!!bound} />;
}

function GoalUpdates({ goal, locale, history = [], bound }: UpdateProps & { history?: Schedule["progressHistory"] }) {
	const { t } = useTranslation();
	const updates: (ProgressItem & { at: string })[] = [];
	const time = (at: string) => (
		<time dateTime={at}>{new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</time>
	);
	const seen = new Set([goal.progress?.trim(), goal.nextStep?.trim()]);
	for (const entry of history) {
		const text = entry.text.trim();
		if (!text || seen.has(text)) continue;
		seen.add(text);
		updates.push({
			id: entry.id,
			at: entry.at,
			time: time(entry.at),
			title: <MessageContent body={text} enableReferences />,
		});
	}
	for (const briefing of goal.briefings ?? [])
		updates.push({
			id: briefing.path,
			at: briefing.at,
			time: time(briefing.at),
			title: <Briefing path={briefing.path} title={goal.title} />,
		});
	for (const transfer of goal.transfers ?? [])
		updates.push({
			id: transfer.at,
			at: transfer.at,
			time: time(transfer.at),
			title: t("tasks.handoffHistory", transfer),
		});
	updates.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

	const latest = history[0];

	return (
		<WatchSource origin={{ kind: "goal", id: goal.id }}>
			<section className="flex flex-col gap-[var(--spacing-3)]">
				{goal.progress && (!bound || goal.progress !== goal.outcome) ? (
					<MessageContent body={goal.progress} enableReferences />
				) : !bound && goal.outcome !== goal.title ? (
					<p className="text-body">{goal.outcome}</p>
				) : null}
				{latest && latest.text.trim() === goal.progress?.trim() ? (
					<div className="text-caption text-[var(--color-text-tertiary)]">{time(latest.at)}</div>
				) : null}
				{goal.nextStep && goal.nextStep !== goal.progress && goal.nextStep !== goal.outcome ? (
					<MessageContent body={goal.nextStep} enableReferences />
				) : null}
				{updates.length ? (
					<h2 className="text-caption text-[var(--color-text-secondary)]">{t("tasks.progressTitle")}</h2>
				) : null}

				<ProgressTimeline items={updates} earlierLabel={t("tasks.earlierProgress")} />
			</section>
		</WatchSource>
	);
}
function Briefing({ path, title }: { path: string; title: string }) {
	const { t } = useTranslation();
	const openMemory = useOpenMemoryFile();
	return (
		<button type="button" className="hover:underline" onClick={() => openMemory(path, title)}>
			{t("botStatus.briefings")}
		</button>
	);
}
