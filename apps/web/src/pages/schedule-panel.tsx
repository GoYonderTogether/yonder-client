import type { ScheduleRun } from "@yonder/protocol";
import { Button, IconButton, ListGroup, ListRow, Menu, TaskIcon } from "@yonder/ui-components";
import { ApiError, useGoals, useSchedule, useScheduleActions, useWatches } from "@yonder/ui-data";
import { ConfirmDialog, SidePageActions, useSidePanel } from "@yonder/ui-shell";
import { Ellipsis, Pin, PinOff } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { useAskMainBot } from "../app/ask-main-bot.tsx";
import { useWatchDetail, WatchUnavailable } from "../app/watch-detail.tsx";
import { useAppNotice } from "../features/shared/notice.tsx";
import { GoalPanel } from "./goal-panel.tsx";
import { itemFailure } from "./items-format.ts";
import { MessageContent } from "./message-content.tsx";
import { recordPinChange } from "./records/record-marks.ts";
import { useRecord, useRecordActions } from "./records/records-api.ts";
import { EarlierEvidence } from "./reference-history.tsx";
import { describePlan, formatInstant, planStatusKey, resultWord } from "./schedule-format.ts";
import { WatchSource } from "./watch-origin.tsx";
import { checkSummary, recordChecks } from "./watch-records.ts";

/**
 * One recurring plan, opened from the goals tab: what it does, when, and how its last runs went.
 * Meta Muse is the reference (2026-11-24): the owner edits one by telling the main Bot (「编辑」 fills
 * the draft) or deletes it; pausing and resuming are the Bot's own tools. A plan the system stopped
 * says so in one word, with no control.
 */
export function SchedulePanel({
	scheduleId,
	fromGoal = false,
	onDeleted,
}: {
	scheduleId: string;
	fromGoal?: boolean;
	onDeleted?: () => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const side = useSidePanel();
	const ask = useAskMainBot();
	const schedules = useSchedule(scheduleId);
	const goals = useGoals();
	const navigate = useNavigate();
	const location = useLocation();
	const actions = useScheduleActions();
	const [deleting, setDeleting] = useState(false);
	const schedule = schedules.data?.id === scheduleId ? schedules.data : undefined;
	const detail = useWatchDetail(schedules, schedule?.title, actions.remove.error, onDeleted);
	const watches = useWatches(detail.ready && schedule?.action === "task" && schedule.kind !== "once", {
		livePlans: true,
	});
	const recordId = `item:${scheduleId}`;
	const query = useRecord(detail.ready && schedule ? recordId : null);
	const record = query.isSuccess && query.data?.id === recordId && query.data.schedule ? query.data : undefined;
	const { change } = useRecordActions();
	const notice = useAppNotice();
	useLayoutEffect(() => {
		if (!detail.ready || !schedule) setDeleting(false);
	}, [detail.ready, schedule]);
	if (!detail.ready || !schedule)
		return (
			<WatchUnavailable
				detail={detail}
				retry={() => {
					void schedules.refetch().then(() => actions.remove.reset());
				}}
			/>
		);
	const status = planStatusKey(schedule.status);
	const check = recordChecks(watches, [schedule]).get(schedule.id);
	const summary = check && checkSummary(check, t);
	const goal =
		!goals.isError && !schedules.isError ? goals.data?.items.find((entry) => entry.id === schedule.goalId) : undefined;
	const contents = schedule.action === "reminder" ? schedule.message : schedule.instruction;

	const blocked = schedule.blockedReason ?? (schedule.lastResult === "failed" ? schedule.lastReason : null);
	const failure = actions.remove.error
		? actions.remove.error instanceof ApiError
			? t(actions.remove.error.messageKey)
			: t("tasks.actionFailed")
		: null;
	const latest = schedule.recentRuns[0];
	const latestAt = schedule.lastRunAt && Date.parse(schedule.lastRunAt);
	const matchesLatest =
		latest &&
		latest.result === schedule.lastResult &&
		[latest.scheduledFor, latest.startedAt].some((at) => at && Date.parse(at) === latestAt);
	const latestItemId = matchesLatest && latest.itemId;
	const latestLabel = [t("tasks.latestRun"), schedule.lastResult && resultWord(schedule.lastResult, t, schedule.action)]
		.filter(Boolean)
		.join(" · ");
	const openItem = (itemId: string) =>
		navigate(`/tasks/${encodeURIComponent(itemId)}`, {
			state: {
				focusOrigin: { key: location.key, conversationId: schedule.conversationId, itemId, avatar: false },
			},
		});
	const rows = (runs: ScheduleRun[]) =>
		runs.map((run) => {
			const { itemId, outputMessageId } = run;
			const result = run.result && resultWord(run.result, t, schedule.action);
			const both = itemId && outputMessageId;
			const openMessage = () => {
				if (!outputMessageId) return;
				const path = `/messages/${encodeURIComponent(schedule.conversationId)}`;
				if (location.pathname !== path) return navigate(path, { state: { statusMessageId: outputMessageId } });
				window.dispatchEvent(
					new CustomEvent("yonder:message-jump", {
						detail: { conversationId: schedule.conversationId, messageId: outputMessageId },
					}),
				);
				side.close();
			};
			return (
				<ListRow
					key={run.id}
					wrapTitle
					title={formatInstant(schedule.timezone, run.scheduledFor, locale)}
					subtitle={[
						matchesLatest && !latestItemId && run.id === latest.id ? t("tasks.latestRun") : null,
						both ? result : null,
						run.reason ? itemFailure(run.reason, locale).text : null,
						itemId ? t("tasks.runSource") : outputMessageId ? t("tasks.outputSource") : null,
					]
						.filter(Boolean)
						.join(" · ")}
					trailing={both ? null : result}
					endAction={
						both ? (
							<Button size="sm" variant="link" onClick={openMessage}>
								{t("tasks.outputSource")}
							</Button>
						) : null
					}
					chevron={Boolean(itemId || outputMessageId)}
					disabled={!itemId && !outputMessageId}
					onClick={itemId ? () => openItem(itemId) : openMessage}
				/>
			);
		});
	const items = [
		{ id: "edit", label: t("app.edit") },
		...(record
			? [
					{
						id: "pin",
						label: t(record.pinned ? "records.unpinSchedule" : "records.pinSchedule"),
						icon: record.pinned ? <PinOff /> : <Pin />,
						disabled: change.isPending,
					},
				]
			: []),
		{ id: "delete", label: t("tasks.delete"), tone: "danger" as const },
	];
	return (
		<WatchSource origin={{ kind: "schedule", id: schedule.id }}>
			<div className="w-full p-[var(--spacing-4)]">
				<SidePageActions placement="title">
					<Menu
						label={t("app.more")}
						align="end"
						items={items}
						onSelect={(id) => {
							if (id === "pin" && record && !change.isPending) {
								change.mutate(recordPinChange(record, !record.pinned), {
									onSuccess: () =>
										notice({
											key: record.id,
											tone: "success",
											text: t(record.pinned ? "records.unpinned" : "records.pinnedToHome"),
										}),
									onError: () => notice({ key: record.id, text: t("records.failed"), tone: "error" }),
								});
							}
							if (id === "delete") return setDeleting(true);
							if (id === "edit") ask(t("tasks.presetScheduleEdit", { title: schedule.title }));
						}}
						trigger={(props) => (
							<IconButton {...props} size="sm" aria-label={t("app.more")} disabled={actions.remove.isPending}>
								<Ellipsis size={18} aria-hidden="true" />
							</IconButton>
						)}
					/>
				</SidePageActions>
				<article className="flex flex-col gap-[var(--spacing-4)] wrap-anywhere">
					<p className="text-caption text-[var(--color-text-secondary)]">
						<span>{t(status ?? "tasks.scheduleActive")}</span>
						{!summary && <> · {describePlan(schedule, t)}</>}
					</p>
					{summary && (
						<div>
							<p className="text-body">{summary.title}</p>
							<p className="text-caption text-[var(--color-text-secondary)]">
								{t(summary.reportOnly ? "tasks.reportOnlyScope" : "tasks.recordPlanScope")}
							</p>
							{summary.progress && (
								<p className="text-caption text-[var(--color-text-secondary)]">{summary.progress}</p>
							)}
						</div>
					)}
					{summary && contents ? (
						<details key={scheduleId} className="text-body">
							<summary className="cursor-pointer py-[var(--spacing-2)]">
								{t(summary.reportOnly ? "tasks.reportCriteria" : "tasks.planInstructions")}
							</summary>
							<p className="text-caption text-[var(--color-text-secondary)]">{t("tasks.savedInstructions")}</p>
							<p className="mt-[var(--spacing-2)] whitespace-pre-wrap wrap-anywhere">{contents}</p>
						</details>
					) : null}
					{failure && !deleting ? (
						<p role="alert" className="text-caption text-[var(--color-danger)]">
							{failure}
						</p>
					) : null}
					{blocked ? (
						<p className="text-caption text-[var(--color-danger)]">{itemFailure(blocked, locale).text}</p>
					) : null}
					{latestItemId ? (
						<ListGroup appearance="plain">
							<ListRow
								title={latestLabel}
								subtitle={formatInstant(schedule.timezone, latest.scheduledFor, locale)}
								chevron
								onClick={() => openItem(latestItemId)}
							/>
						</ListGroup>
					) : schedule.lastResult ? (
						<p className="text-body">
							{[latestLabel, schedule.lastRunAt ? formatInstant(schedule.timezone, schedule.lastRunAt, locale) : null]
								.filter(Boolean)
								.join(" · ")}
						</p>
					) : null}
					{!summary && !schedule.goalId && contents && contents !== schedule.title ? (
						<MessageContent body={contents} fromPerson enableReferences />
					) : null}
					{goal ? (
						<ListGroup appearance="plain">
							<ListRow
								title={goal.title}
								leading={<TaskIcon title={goal.title} variant="soft" />}
								chevron
								onClick={() =>
									fromGoal
										? side.back()
										: side.push({
												key: `status-goal:${goal.id}`,
												title: goal.title,
												icon: <TaskIcon title={goal.title} variant="soft" />,
												content: <GoalPanel goalId={goal.id} parentScheduleId={schedule.id} />,
											})
								}
							/>
						</ListGroup>
					) : null}
				</article>
				<aside className="mt-[var(--spacing-5)] text-caption text-[var(--color-text-secondary)]">
					<details key={scheduleId}>
						<summary className="cursor-pointer">{t("tasks.scheduleDetails")}</summary>
						<div className="mt-[var(--spacing-3)] flex flex-col gap-[var(--spacing-3)]">
							<p>
								{schedule.timezone} · {t("botStatus.createdBy")}{" "}
								{t(schedule.createdBy === "user" ? "botStatus.createdByUser" : "botStatus.createdByBot")}
							</p>
							{schedule.status === "active" &&
							schedule.nextRunAt &&
							Date.parse(schedule.nextRunAt) > Date.now() &&
							schedule.kind !== "once" ? (
								<p>{t("tasks.nextRun", { at: formatInstant(schedule.timezone, schedule.nextRunAt, locale) })}</p>
							) : null}
							{!summary && schedule.goalId && contents && contents !== schedule.title ? (
								<div className="text-caption text-[var(--color-text-secondary)] wrap-anywhere">
									<MessageContent body={contents} fromPerson enableReferences />
								</div>
							) : null}
							{schedule.recentRuns.length ? (
								<ListGroup appearance="plain" title={t("tasks.runsTitle")}>
									{rows(schedule.recentRuns)}
									{schedule.recentRuns[4] ? (
										<EarlierEvidence<ScheduleRun>
											scope={["schedule", scheduleId]}
											initial={schedule.recentRuns[4].scheduledFor}
											fetch={async (api, before) => {
												const page = await api.scheduleRuns(scheduleId, before);
												return { items: page.items, next: page.before };
											}}
											render={rows}
										/>
									) : null}
								</ListGroup>
							) : null}
						</div>
					</details>
				</aside>
				<ConfirmDialog
					open={deleting}
					title={t("tasks.delete")}
					body={schedule.title}
					confirmLabel={t("tasks.delete")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					backLabel={t("app.back")}
					busy={actions.remove.isPending}
					error={actions.remove.error ? failure : null}
					onCancel={() => {
						if (actions.remove.isPending) return;
						actions.remove.reset();
						setDeleting(false);
					}}
					onConfirm={() => {
						if (actions.remove.isPending) return;
						actions.remove.mutate(schedule.id, {
							onSuccess: () => {
								setDeleting(false);
								detail.deleted();
							},
						});
					}}
				/>
			</div>
		</WatchSource>
	);
}
