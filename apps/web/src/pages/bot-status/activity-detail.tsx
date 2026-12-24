import type { ItemDetail, ItemSummary } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useItem } from "@yonder/ui-data";
import { useShellChrome, useSidePanel } from "@yonder/ui-shell";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { FileQuoteHost, useReadingSource } from "../../app/reading-source.tsx";
import { itemUnavailable } from "../item-access.ts";
import { cleanSummary, itemFailure } from "../items-format.ts";
import { type ProgressItem, ProgressTimeline, useInitialBottomScroll } from "../progress-timeline.tsx";
import { taskBrief } from "../task-brief.ts";
import { TaskOutputFiles } from "../task-detail.tsx";
import { isReadingTask, TaskReading } from "../task-reading.tsx";
import { activityState, activitySummary } from "./activity-item.ts";

export function ActivityDetail({
	summary,
	quote,
	dismissStatus,
}: {
	summary: ItemSummary;
	quote: boolean;
	dismissStatus?: (() => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const navigate = useNavigate();
	const side = useSidePanel();
	const { desktop } = useShellChrome();
	const reading = useReadingSource();
	const query = useItem(summary.id);
	const rootRef = useRef<HTMLElement>(null);
	useInitialBottomScroll(rootRef, query.data ? `detail:${query.data.id}` : `summary:${summary.id}`, summary.id);
	if (itemUnavailable(query.error))
		return (
			<div role="alert" className="p-[var(--spacing-4)] text-caption">
				{t("app.loadFailed")}
				<Button variant="link" onClick={() => void query.refetch()}>
					{t("app.retry")}
				</Button>
			</div>
		);
	const detail = query.data;
	const item = detail ?? summary;
	const stateKey = activityState(item);
	const state = stateKey ? t(stateKey) : "";
	const task = isReadingTask(item);
	const result = task ? null : activitySummary(item, i18n.language);
	const excerpt = result && result !== item.title ? cleanSummary(result, 360) : undefined;
	const quoteText = task && detail ? detail.waitingReason || taskBrief(detail) : excerpt;
	const hasStateNode = Boolean(item.endedAt && state && item.state !== "running");
	const open = (path: string) => {
		dismissStatus?.();
		// On phones the activity owns a history entry. Closing it would pop the destination.
		if (!desktop && path.startsWith("/tasks/")) {
			void navigate(path, { replace: true, state: { fromBotActivity: true } });
			return;
		}
		side.close();
		void navigate(path);
	};
	return (
		<article
			ref={rootRef}
			className="mx-auto flex w-full max-w-[var(--width-reading)] flex-col gap-[var(--spacing-5)] p-[var(--spacing-4)]"
		>
			{(!hasStateNode || excerpt || quote) && (
				<div ref={quote ? reading(summary.title, quoteText || state) : undefined}>
					<div className="flex items-center justify-between text-caption text-[var(--color-text-secondary)]">
						{!hasStateNode && <span>{state}</span>}
						{quote && <FileQuoteHost />}
					</div>
					{excerpt && <p className="mt-[var(--spacing-2)] text-body wrap-anywhere">{excerpt}</p>}
				</div>
			)}
			{task && detail ? (
				<>
					{detail.failureReason ? (
						<p role="note">{itemFailure(detail.failureReason, i18n.resolvedLanguage ?? i18n.language).text}</p>
					) : null}
					<TaskReading key={detail.id} item={detail} />
					{detail.files?.length ? <TaskOutputFiles paths={detail.files} /> : null}
				</>
			) : (
				<ActivityProgress item={item} detail={detail} endState={hasStateNode ? state : ""} />
			)}
			{query.isError && (
				<p role="alert" className="text-caption">
					{t("app.loadFailed")}
				</p>
			)}
			<div className="flex flex-wrap gap-[var(--spacing-4)] text-body text-[var(--color-text-secondary)]">
				{item.conversationId && (
					<button
						type="button"
						className="min-h-[var(--hit-target)] hover:underline"
						onClick={() => open(`/messages/${encodeURIComponent(item.conversationId)}`)}
					>
						{t("me.reference.chat")}
					</button>
				)}
				<button
					type="button"
					className="min-h-[var(--hit-target)] hover:underline"
					onClick={() => open(`/tasks/${encodeURIComponent(item.id)}`)}
				>
					{t("tasks.openFullItem")}
				</button>
			</div>
		</article>
	);
}

function ActivityProgress({
	item,
	detail,
	endState,
}: {
	item: ItemSummary;
	detail: ItemDetail | undefined;
	endState: string;
}) {
	const { t, i18n } = useTranslation();
	const stamp = (at: string) => (
		<time dateTime={at}>{new Date(at).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" })}</time>
	);
	const steps: ProgressItem[] = [
		{
			id: "start",
			title: t("tasks.itemStarted"),
			time: stamp(item.startedAt),
		},
	];
	// Only display user-facing labels, never raw tool arguments or internal event kinds.
	for (const [index, step] of [...(detail?.steps ?? [])]
		.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
		.entries()) {
		const label = step.detail?.label;
		if (typeof label === "string" && label.trim())
			steps.push({ id: String(index), title: label, time: stamp(step.at) });
	}
	if (detail?.activity?.currentLabel)
		steps.push({ id: "current", title: detail.activity.currentLabel, time: stamp(detail.activity.at) });
	if (endState && item.endedAt) steps.push({ id: "end", title: endState, time: stamp(item.endedAt) });
	return (
		<section>
			<h3 className="mb-[var(--spacing-3)] text-body font-medium">{t("tasks.progressTitle")}</h3>
			<ProgressTimeline items={steps} label={t("tasks.progressTitle")} earlierLabel={t("tasks.earlierProgress")} />
		</section>
	);
}
