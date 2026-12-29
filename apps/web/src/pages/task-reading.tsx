import type { ItemDetail, ItemSummary } from "@yonder/protocol";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageContent } from "./message-content.tsx";
import { taskBrief } from "./task-brief.ts";

export function isReadingTask(item: ItemSummary) {
	return item.source === "subtask" || item.source === "schedule_run";
}

/** Fallback for an outcome that has no corresponding reply in the conversation. */
export function TaskReading({ item }: { item: ItemDetail }) {
	const { t } = useTranslation();
	const waiting = item.state === "waiting_user";
	const waitingReason = item.waitingReason?.trim();
	const summary = item.latestSummary;
	const question = waiting
		? waitingReason === summary
			? item.result?.trim() || waitingReason
			: waitingReason || item.result?.trim()
		: null;
	const brief = waiting ? null : taskBrief(item);
	const result = item.result?.trim();
	const markdown = item.progressMarkdown?.trim();
	if (markdown)
		return (
			<div key={item.id} className="flex min-w-0 flex-col gap-[var(--spacing-4)] text-body wrap-anywhere">
				<MessageContent body={markdown} />
				{waiting && waitingReason && !markdown.includes(waitingReason) && <MessageContent body={waitingReason} />}
				{result && result !== item.title && result !== waitingReason && !markdown.includes(result) && (
					<TaskDisclosure label={t("tasks.detailedResult")}>
						<MessageContent body={result} />
					</TaskDisclosure>
				)}
			</div>
		);
	const showResult = result && result !== brief && result !== question && result !== item.title;
	const report = item.state === "completed" && !brief && showResult && result.length > 80 ? result : null;
	return (
		<div key={item.id} className="flex min-w-0 flex-col gap-[var(--spacing-4)] text-body wrap-anywhere">
			{question ? <MessageContent body={question} /> : brief ? <p>{brief}</p> : null}
			{report ? (
				<TaskReport body={report} />
			) : showResult ? (
				<TaskDisclosure label={t("tasks.detailedResult")}>
					<MessageContent body={result} />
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

export function TaskDisclosure({ label, children }: { label: string; children: ReactNode }) {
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
				<span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-[var(--spacing-2)]">{label}</span>
				<ChevronRight aria-hidden size={ICON_SIZE.sm} className={open ? "rotate-90" : undefined} />
			</button>
			<div id={id} hidden={!open} className="pb-[var(--spacing-4)]">
				{open && children}
			</div>
		</div>
	);
}
