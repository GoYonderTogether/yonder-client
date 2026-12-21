import type { ItemSummary } from "@yonder/protocol";
import { useItem } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { FileQuoteHost, useReadingSource } from "../../app/reading-source.tsx";
import { cleanSummary } from "../items-format.ts";
import { type ProgressItem, ProgressTimeline } from "../progress-timeline.tsx";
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
	const reading = useReadingSource();
	const query = useItem(summary.id);
	const detail = query.data;
	const item = detail ?? summary;
	const stateKey = activityState(item);
	const state = stateKey ? t(stateKey) : "";
	const result = activitySummary(item, i18n.language);
	const excerpt = result && result !== item.title ? cleanSummary(result, 360) : undefined;
	const stamp = (at: string) => (
		<time dateTime={at}>{new Date(at).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" })}</time>
	);
	const steps: ProgressItem[] = [];
	const hasStateNode = Boolean(item.endedAt && state && item.state !== "running");
	if (hasStateNode && item.endedAt) steps.push({ id: "end", title: state, time: stamp(item.endedAt) });
	if (detail?.activity?.currentLabel)
		steps.push({ id: "current", title: detail.activity.currentLabel, time: stamp(detail.activity.at) });
	// Only display user-facing labels, never raw tool arguments or internal event kinds.
	for (const [index, step] of [...(detail?.steps ?? [])]
		.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
		.entries()) {
		const label = step.detail?.label;
		if (typeof label === "string" && label.trim())
			steps.push({ id: String(index), title: label, time: stamp(step.at) });
	}
	steps.push({
		id: "start",
		title: t("tasks.itemStarted"),
		time: stamp(item.startedAt),
	});
	const open = (path: string) => {
		dismissStatus?.();
		side.close();
		void navigate(path);
	};
	return (
		<article className="mx-auto flex w-full max-w-[var(--width-reading)] flex-col gap-[var(--spacing-5)] p-[var(--spacing-4)]">
			{(!hasStateNode || excerpt || quote) && (
				<div ref={quote ? reading(summary.title, excerpt || state) : undefined}>
					<div className="flex items-center justify-between text-caption text-[var(--color-text-secondary)]">
						{!hasStateNode && <span>{state}</span>}
						{quote && <FileQuoteHost />}
					</div>
					{excerpt && <p className="mt-[var(--spacing-2)] text-body wrap-anywhere">{excerpt}</p>}
				</div>
			)}
			<section>
				<h3 className="mb-[var(--spacing-3)] text-body font-medium">{t("tasks.progressTitle")}</h3>
				<ProgressTimeline items={steps} label={t("tasks.progressTitle")} earlierLabel={t("tasks.earlierProgress")} />
				{query.isError && (
					<p role="alert" className="text-caption">
						{t("app.loadFailed")}
					</p>
				)}
			</section>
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
