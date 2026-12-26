import type { ItemStep } from "@yonder/protocol";
import { Button, FileTypeIcon, TaskGlyph } from "@yonder/ui-components";
import { ApiError, useItem } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { itemUnavailable } from "./item-access.ts";
import { itemFailure, itemTrailingKey } from "./items-format.ts";
import { memoryFileRoute, useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import { pathLastSegment } from "./memory/memory-view.ts";
import { MessageContent } from "./message-content.tsx";
import { useInitialBottomScroll } from "./progress-timeline.tsx";
import { FullTaskLink } from "./task-open-link.tsx";
import { isReadingTask, TaskReading } from "./task-reading.tsx";

export function useOpenTaskDetail() {
	const side = useOptionalSidePanel();
	return (id: string, title: string): boolean => {
		if (!side) return false;
		side.open({
			key: `task:${id}`,
			title,
			icon: <TaskGlyph size={ICON_SIZE.sm} aria-hidden="true" />,
			content: <TaskDetail id={id} />,
		});
		return true;
	};
}

export function TaskOutputFiles({ paths }: { paths: readonly string[] }) {
	const open = useOpenMemoryFile();
	return paths.length ? (
		<ul className="flex flex-col gap-[var(--spacing-2)]">
			{[...new Set(paths)].map((path) => (
				<li key={path}>
					<Link
						to={memoryFileRoute(path)}
						className="inline-flex max-w-full items-center gap-[var(--spacing-2)] text-[var(--color-accent-text)] underline-offset-2 hover:underline"
						onClick={(event) => {
							if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
							event.preventDefault();
							open(path);
						}}
					>
						<FileTypeIcon file={{ name: pathLastSegment(path) }} size={16} />
						<span className="truncate">{pathLastSegment(path)}</span>
					</Link>
				</li>
			))}
		</ul>
	) : null;
}

function stepLabel(step: ItemStep) {
	const detail = step.detail;
	const tool = detail && typeof detail.tool === "string" ? detail.tool : null;
	const label = detail && typeof detail.label === "string" ? detail.label : null;
	return label || tool || step.kind;
}

function TaskDetail({ id }: { id: string }) {
	const { t, i18n } = useTranslation();
	const query = useItem(id);
	const item = itemUnavailable(query.error) ? undefined : query.data;
	const [stepsOpen, setStepsOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	useInitialBottomScroll(rootRef, item?.id, id);
	if (!item)
		return (
			<div className="p-[var(--spacing-4)] text-[var(--color-text-secondary)]" role="status">
				{t(
					query.error instanceof ApiError && query.error.code === "not_found"
						? "tasks.itemNotFound"
						: query.isError
							? "app.loadFailed"
							: "app.loading",
				)}
				{query.isError ? (
					<Button variant="link" onClick={() => void query.refetch()}>
						{t("app.retry")}
					</Button>
				) : null}
			</div>
		);
	const reading = isReadingTask(item);
	const text = item.result || (item.source === "conversation" ? null : item.instruction);
	const state = reading && item.endedAt ? null : itemTrailingKey(item);
	const start = new Date(item.startedAt);
	const started =
		!reading && Number.isFinite(start.valueOf())
			? new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" }).format(start)
			: null;
	return (
		<div ref={rootRef} data-task-pane-reader className="flex flex-col">
			<div className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-4)]">
				<div className="flex items-center gap-[var(--spacing-2)] empty:hidden">
					{state || started ? (
						<p className="flex flex-1 flex-wrap gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
							{state ? <span>{t(state)}</span> : null}
							{started ? <time dateTime={item.startedAt}>{t("tasks.itemStartedAt", { at: started })}</time> : null}
						</p>
					) : null}
					<FullTaskLink id={id} />
				</div>
				{item.steps.length > 0 ? (
					<div className="flex flex-col gap-[var(--spacing-2)]">
						<button
							type="button"
							data-task-steps-toggle
							aria-expanded={stepsOpen}
							className="flex items-center gap-[var(--spacing-1)] rounded-[var(--radius-control-sm)] bg-[var(--color-bg-chrome)] px-[var(--spacing-3)] py-[var(--spacing-2)] text-start text-caption text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle-hover)]"
							onClick={() => setStepsOpen((open) => !open)}
						>
							<span className="flex-1 truncate">
								{stepsOpen ? t("tasks.topicHideSteps") : t("tasks.topicStepsToggle", { count: item.steps.length })}
							</span>
							{stepsOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
						</button>
						{stepsOpen ? (
							<ol
								data-task-steps-list
								className="flex flex-col gap-[var(--spacing-1)] rounded-[var(--radius-control)] bg-[var(--color-bg-chrome)] p-[var(--spacing-3)] text-caption"
							>
								{item.steps.map((step) => (
									<li
										key={`${step.at}-${step.kind}-${stepLabel(step)}`}
										className="flex items-center justify-between gap-[var(--spacing-2)] text-[var(--color-text-secondary)]"
									>
										<span className="min-w-0 flex-1 truncate">{stepLabel(step)}</span>
										<time className="shrink-0 text-micro text-[var(--color-text-tertiary)]" dateTime={step.at}>
											{new Intl.DateTimeFormat(i18n.resolvedLanguage, {
												hour: "2-digit",
												minute: "2-digit",
											}).format(new Date(step.at))}
										</time>
									</li>
								))}
							</ol>
						) : null}
					</div>
				) : null}
				{reading ? <TaskReading key={item.id} item={item} /> : text ? <MessageContent body={text} /> : null}
				{item.failureReason && item.state !== "waiting_user" ? (
					<p role="note" className="text-caption text-[var(--color-danger)]">
						{itemFailure(item.failureReason, i18n.resolvedLanguage ?? i18n.language).text}
					</p>
				) : null}
				{item.files?.length ? <TaskOutputFiles paths={item.files} /> : null}
			</div>
		</div>
	);
}
