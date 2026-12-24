import type { ItemDetail, ItemSummary } from "@yonder/protocol";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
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
	progress.push({ id: "start", title: t("tasks.itemStarted"), time: stamp(item.startedAt) });

	// Only labels are intended for readers. Never fall back to tool names, arguments or error codes.
	const labels: { text: unknown; at: string }[] = [];
	if (item.activity?.currentLabel) labels.push({ text: item.activity.currentLabel, at: item.activity.at });
	for (const step of item.steps ?? []) labels.push({ text: step.detail?.label, at: step.at });
	const seen = new Set([item.title, brief, question, t("tasks.itemStarted"), state && t(state)]);
	const distinctSteps: ProgressItem[] = [];
	for (const { text, at } of labels.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
		const label = taskStatement(text, item.title)?.replace(/\s+/gu, " ");
		if (!label || seen.has(label)) continue;
		seen.add(label);
		distinctSteps.push({ id: `step:${label}`, title: label, time: stamp(at) });
	}
	progress.push(...distinctSteps.reverse());
	if (item.endedAt && state && item.state !== "running" && !question)
		progress.push({ id: "end", title: t(state), time: stamp(item.endedAt) });

	const report = item.state === "completed" && !brief && showResult && result.length > 80 ? result : null;
	const timeline = (
		<ProgressTimeline items={progress} label={t("tasks.progressTitle")} earlierLabel={t("tasks.earlierProgress")} />
	);
	return (
		<div key={item.id} className="flex min-w-0 flex-col gap-[var(--spacing-4)] text-body wrap-anywhere">
			{question ? (
				<section className="flex flex-col gap-[var(--spacing-2)]">
					<h3 className="text-caption font-medium text-[var(--color-text-secondary)]">{t("tasks.needsYou")}</h3>
					<div className="text-[length:var(--text-h3)] font-medium leading-relaxed">
						<MessageContent body={question} />
					</div>
				</section>
			) : brief ? (
				<p>{brief}</p>
			) : null}
			{report ? (
				<TaskReport body={report} />
			) : showResult ? (
				<TaskDisclosure label={t("tasks.detailedResult")}>
					<MessageContent body={result} />
				</TaskDisclosure>
			) : null}
			{report || question ? (
				<TaskDisclosure
					label={t("tasks.taskExecution")}
					detail={
						item.endedAt && state ? (
							<span className="text-caption">
								{!question && `${t(state)} · `}
								{stamp(item.endedAt)}
							</span>
						) : null
					}
				>
					{timeline}
				</TaskDisclosure>
			) : (
				<section>
					<h3 className="mb-[var(--spacing-3)] text-body font-medium">{t("tasks.progressTitle")}</h3>
					{timeline}
				</section>
			)}
			{showInstruction ? (
				<TaskDisclosure label={t("tasks.taskInstructions")}>
					<MessageContent body={instruction} />
				</TaskDisclosure>
			) : null}
		</div>
	);
}

// Preserve the opening paragraphs as an excerpt. Only taskBrief can supply a conclusion.
function reportExcerpt(body: string) {
	const limit = 168;
	const prefix = Array.from(body.slice(0, limit * 2))
		.slice(0, limit)
		.join("");
	const paragraphs = prefix.split(/\r?\n\s*\r?\n/u);
	if (paragraphs.length > 4) return paragraphs.slice(0, 4).join("\n\n");
	if (prefix === body) return body;
	const lastBreak = prefix.lastIndexOf("\n");
	if (lastBreak > 80) return prefix.slice(0, lastBreak).trimEnd();
	const sentence = [...prefix.matchAll(/[。！？]|[.!?](?=\s)/gu)].at(-1);
	return sentence && sentence.index >= 80 ? prefix.slice(0, sentence.index + 1) : prefix.trimEnd();
}

function TaskReport({ body }: { body: string }) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const id = useId();
	const excerpt = reportExcerpt(body);
	const folded = !open && excerpt !== body;
	return (
		<section>
			<h3 className="mb-[var(--spacing-2)] text-caption font-medium text-[var(--color-text-secondary)]">
				{t(folded ? "tasks.taskResultPreview" : "tasks.itemResult")}
			</h3>
			<div id={id}>
				<MessageContent body={folded ? excerpt : body} />
			</div>
			{excerpt !== body ? (
				<button
					type="button"
					aria-controls={id}
					aria-expanded={open}
					className="inline-flex min-h-[var(--hit-target)] items-center gap-[var(--spacing-1)] text-caption font-medium text-[var(--color-accent-text)]"
					onClick={() => setOpen(!open)}
				>
					{t(open ? "tasks.taskCollapseResult" : "tasks.taskExpandResult")}
					<ChevronDown aria-hidden size={ICON_SIZE.sm} className={open ? "rotate-180" : undefined} />
				</button>
			) : null}
		</section>
	);
}

function TaskDisclosure({ label, detail, children }: { label: string; detail?: ReactNode; children: ReactNode }) {
	const [open, setOpen] = useState(false);
	const id = useId();
	return (
		<div className="min-w-0 border-t border-[var(--color-border-default)]">
			<button
				type="button"
				className="flex min-h-[var(--hit-target)] w-full items-center justify-between gap-[var(--spacing-2)] text-start text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen(!open)}
			>
				<span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-[var(--spacing-2)]">
					{label}
					{detail}
				</span>
				<ChevronRight aria-hidden size={ICON_SIZE.sm} className={open ? "rotate-90" : undefined} />
			</button>
			<div id={id} hidden={!open} className="pb-[var(--spacing-4)]">
				{open && children}
			</div>
		</div>
	);
}
