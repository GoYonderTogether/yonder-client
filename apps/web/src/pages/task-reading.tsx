import type { ItemDetail, ItemSummary } from "@yonder/protocol";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { activityState } from "./bot-status/activity-item.ts";
import { MessageContent } from "./message-content.tsx";
import { type ProgressItem, ProgressTimeline } from "./progress-timeline.tsx";
import { taskBrief, taskStatement } from "./task-brief.ts";

export function isReadingTask(item: ItemSummary) {
	return item.source === "subtask" || item.source === "schedule_run";
}

export function TaskReading({ item }: { item: ItemDetail }) {
	const { t, i18n } = useTranslation();
	const waiting = item.state === "waiting_user";
	const question = waiting ? item.waitingReason?.trim() || item.result?.trim() : null;
	const brief = waiting ? null : taskBrief(item);
	const result = item.result?.trim();
	const instruction = item.instruction?.trim();
	const showResult = result && result !== brief && result !== question && result !== item.title;
	const showInstruction =
		instruction && instruction !== result && instruction !== question && instruction !== item.title;
	const state = activityState(item);
	const progress: ProgressItem[] = [];
	const stamp = (at: string) => (
		<time dateTime={at}>{new Date(at).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" })}</time>
	);
	if (item.endedAt && state && item.state !== "running")
		progress.push({ id: "end", title: t(state), time: stamp(item.endedAt) });

	// Only labels are intended for readers. Never fall back to tool names, arguments or error codes.
	const labels: { text: unknown; at: string }[] = [];
	if (item.activity?.currentLabel) labels.push({ text: item.activity.currentLabel, at: item.activity.at });
	for (const step of item.steps ?? []) labels.push({ text: step.detail?.label, at: step.at });
	const seen = new Set([item.title, brief, question, t("tasks.itemStarted"), state && t(state)]);
	for (const { text, at } of labels.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
		const label = taskStatement(text, item.title)?.replace(/\s+/gu, " ");
		if (!label || seen.has(label)) continue;
		seen.add(label);
		progress.push({ id: `step:${label}`, title: label, time: stamp(at) });
	}
	progress.push({ id: "start", title: t("tasks.itemStarted"), time: stamp(item.startedAt) });

	return (
		<div key={item.id} className="flex min-w-0 flex-col gap-[var(--spacing-5)] text-body wrap-anywhere">
			{question ? <MessageContent body={question} /> : brief ? <p>{brief}</p> : null}
			<section>
				<h3 className="mb-[var(--spacing-3)] text-body font-medium">{t("tasks.progressTitle")}</h3>
				<ProgressTimeline items={progress} label={t("tasks.progressTitle")} earlierLabel={t("tasks.earlierProgress")} />
			</section>
			{showResult || showInstruction ? (
				<div className="min-w-0 divide-y divide-[var(--color-border-default)] border-t border-[var(--color-border-default)]">
					{showResult ? <TaskText label={t("tasks.detailedResult")} body={result} /> : null}
					{showInstruction ? <TaskText label={t("tasks.taskInstructions")} body={instruction} /> : null}
				</div>
			) : null}
		</div>
	);
}

function TaskText({ label, body }: { label: string; body: string }) {
	const [open, setOpen] = useState(false);
	const id = useId();
	return (
		<div>
			<button
				type="button"
				className="flex min-h-[var(--hit-target)] w-full items-center justify-between gap-[var(--spacing-2)] text-start text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen(!open)}
			>
				{label}
				<ChevronRight aria-hidden size={ICON_SIZE.sm} className={open ? "rotate-90" : undefined} />
			</button>
			<div id={id} hidden={!open} className="pb-[var(--spacing-4)]">
				{open && <MessageContent body={body} />}
			</div>
		</div>
	);
}
