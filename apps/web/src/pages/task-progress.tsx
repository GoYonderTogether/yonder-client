import { SystemNotice } from "@yonder/chat-presentation";
import type { ItemDetail, Message } from "@yonder/protocol";
import { Disclosure } from "@yonder/ui-components";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { activityPreview } from "./bot-status/activity-item.ts";
import { ItemCheck } from "./bot-status/item-check.tsx";
import { itemLatestSummary, itemUpdates, useItemMarks } from "./item-updates.ts";
import { LongMessageCollapse } from "./long-message-collapse.tsx";
import { MessageContent } from "./message-content.tsx";
import { documentPreview, messagePreview } from "./message-preview.ts";
import { TaskBubble } from "./static-message-bubble.tsx";
import { taskStatement } from "./task-brief.ts";

const pageSize = 5;
const updateState = {
	completed: "questionCards.done",
	running: "tasks.itemStateRunning",
	waiting_user: "tasks.needsYou",
	upcoming: "tasks.progressUpcoming",
	failed: "tasks.itemStateFailed",
} as const;

// An excerpt belongs only to the folded report. Never show a cut sentence or technical evidence.
function reportOpening(report: string) {
	const first = report.split(/\r?\n/, 1)[0] ?? "";
	if (/^[#>]|^`{3}|^~~~/.test(first) || activityPreview(first) !== first) return null;
	const text = documentPreview(first);
	if (!/\p{L}/u.test(text) || /[\\/_=]|[：:,，…]$/u.test(text) || activityPreview(text) !== text) return null;
	return text;
}

// History belongs to the user-facing item, never to a single execution or its tool calls.
export function TaskProgress({ item, messages = [] }: { item: ItemDetail; messages?: readonly Message[] }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const updates = itemUpdates(item);
	const waiting = item.state === "waiting_user";
	// Prefer original messages and their usable controls. An item can also carry
	// a report or a question that was never delivered as a message.
	const visible = new Set(
		messages.flatMap((message) => [
			message.body?.trim(),
			...(message.questionCard?.questions.map(({ question }) => question.trim()) ?? []),
		]),
	);
	const distinct = (value: string | null | undefined) => {
		const text = value?.trim();
		return text && text !== item.title.trim() && !visible.has(text) ? text : null;
	};
	const markdown = distinct(item.progressMarkdown);
	const report = waiting || item.state === "completed" ? distinct(item.result) : null;
	const preview = report && activityPreview(report);
	const technical = report && preview !== report;
	const readable = technical ? (waiting && preview !== "…" ? preview : null) : report;
	const summary = distinct(
		itemLatestSummary(item, locale) ??
			(item.state === "running" ? taskStatement(item.activity?.currentLabel, item.title) : null),
	);
	const note = waiting && markdown ? distinct(item.waitingReason) : summary;
	const showNote =
		note &&
		!markdown?.includes(note) &&
		!(readable && (readable.includes(note) || taskStatement(readable, item.title) === note)) &&
		!(item.result && visible.has(item.result.trim()) && item.result.includes(note));
	const failure = showNote && !waiting && item.failureReason && !item.latestSummary && !markdown;
	const showReport = report && !markdown?.includes(report);
	const execution = item.executionId ?? item.id;
	const detailsId = useId();
	const [detailsFor, setDetailsFor] = useState<string>();
	const expanded = detailsFor === execution;
	const opening =
		report && technical && !waiting && !expanded && !markdown && !showNote ? distinct(reportOpening(report)) : null;
	const prose = (part: "progress" | "result", body: string) => {
		const content = <MessageContent body={body} />;
		// Older responses may carry the only pending question at the end of the report.
		if (waiting) return content;
		const id = `item:${item.source}:${execution}:${part}`;
		return (
			<LongMessageCollapse key={id} messageId={id} self={false} streaming={false}>
				{content}
			</LongMessageCollapse>
		);
	};
	const marks = useItemMarks(item);
	const [expandedHistory, setOpen] = useState<boolean>();
	const open =
		expandedHistory ??
		(waiting ||
			item.state === "failed" ||
			updates.some((update) => update.state === "waiting_user" || update.state === "failed") ||
			!(messages.length || markdown || showNote || showReport || item.files?.length));
	// Anchor the first revealed update so incoming updates don't push it out of view.
	const [oldest, setOldest] = useState<string>();
	const first = oldest ? updates.findIndex((entry) => entry.id === oldest) : -1;
	const start = first < 0 ? Math.max(0, updates.length - pageSize) : first;
	const blocker = updates.findIndex((entry) => entry.state === "waiting_user" && !marks.marked(entry.id));
	const listId = useId();
	const list = useRef<HTMLOListElement>(null);
	const jump = useRef(false);
	useLayoutEffect(() => {
		if (open && jump.current && blocker >= start) {
			jump.current = false;
			list.current?.querySelector<HTMLElement>("[data-pending-update]")?.focus();
		}
	}, [start, open, blocker]);

	const marked = marks.marked();
	const label = t("tasks.progressTitle");
	const line =
		"relative flex gap-[var(--spacing-2)] pb-[var(--spacing-4)] last:pb-0 before:absolute before:top-[26px] before:bottom-[4px] before:left-[15px] before:w-[2px] before:rounded-full before:bg-[var(--color-border-default)] last:before:hidden";
	const header = (
		<>
			{marked && <p className="text-caption text-[var(--color-text-secondary)]">{t("tasks.progressMarked")}</p>}
			{failure && (
				<SystemNotice as="div" role="note">
					{note}
				</SystemNotice>
			)}
			{markdown || (showNote && !failure) || showReport ? (
				<TaskBubble>
					<div className="flex min-w-0 flex-col gap-[var(--spacing-2)] text-body wrap-anywhere">
						{showNote && !failure && <MessageContent body={activityPreview(note)} />}
						{markdown && prose("progress", markdown)}
						{showReport && readable && prose("result", readable)}
						{opening && !messages.some(({ body }) => body && messagePreview(body).includes(opening)) && (
							<p>{opening}</p>
						)}
						{showReport && technical && (
							<div className="min-w-0 border-t border-[var(--color-border-default)]">
								<Disclosure
									label={t("tasks.detailedResult")}
									expanded={expanded}
									controls={detailsId}
									onToggle={() => setDetailsFor(expanded ? undefined : execution)}
								/>
								{expanded && (
									<div id={detailsId}>
										<MessageContent body={report} />
									</div>
								)}
							</div>
						)}
					</div>
				</TaskBubble>
			) : null}
			{blocker >= 0 && (!open || blocker < start) && (
				<button
					type="button"
					className="self-start text-caption text-[var(--color-accent-text)] hover:underline"
					onClick={() => {
						jump.current = true;
						setOldest(updates[Math.min(start, blocker)]?.id);
						setOpen(true);
					}}
				>
					{t("tasks.progressJump")}
				</button>
			)}
		</>
	);
	if (!updates.length) return header;
	return (
		<>
			{header}
			<TaskBubble>
				<section className="min-w-0">
					<Disclosure
						label={label}
						summary={updates.length}
						expanded={open}
						controls={listId}
						onToggle={() => setOpen(!open)}
					/>
					<ol id={listId} ref={list} aria-label={label} hidden={!open} className="mt-[var(--spacing-3)] list-none p-0">
						<li className={line}>
							<div className="flex size-8 shrink-0 items-center justify-center">
								<ItemCheck state="completed" title={t("tasks.itemStarted")} marked={false} />
							</div>
							<time
								dateTime={item.startedAt}
								title={new Date(item.startedAt).toLocaleString(locale)}
								className="pt-[var(--spacing-1)] text-body"
							>
								{t("tasks.itemStarted")}
							</time>
						</li>
						{start > 0 && (
							<li className={line}>
								<div className="flex size-8 shrink-0 items-center justify-center">
									<span className="size-2 rounded-full bg-[var(--color-text-tertiary)]" />
								</div>
								<button
									type="button"
									className="text-start text-body text-[var(--color-text-tertiary)] hover:text-[var(--color-text-primary)]"
									onClick={() => setOldest(updates[Math.max(0, start - pageSize)]?.id)}
								>
									{t("tasks.earlierProgress")}
								</button>
							</li>
						)}
						{updates.slice(start).map((update, offset) => {
							const done = marks.marked(update.id);
							return (
								<li
									key={update.id}
									className={line}
									tabIndex={-1}
									data-pending-update={start + offset === blocker ? "" : undefined}
								>
									<div className="flex size-8 shrink-0 items-center justify-center">
										<ItemCheck
											title={update.title}
											state={update.state}
											marked={done}
											onToggle={() => marks.toggle(update.id)}
										/>
									</div>
									<div className="min-w-0 flex-1 pt-[var(--spacing-1)] wrap-anywhere">
										<h3 className="text-body font-medium">
											<time dateTime={update.at} title={new Date(update.at).toLocaleString(locale)}>
												{update.title}
											</time>
											<span className="sr-only">{t(updateState[update.state])}</span>
										</h3>
										{update.description && update.description !== update.title && (
											<p className="mt-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
												{update.description}
											</p>
										)}
										{done && (
											<p className="text-caption text-[var(--color-text-secondary)]">
												{t("tasks.progressMarked")} · {t(updateState[update.state])}
											</p>
										)}
									</div>
								</li>
							);
						})}
					</ol>
				</section>
			</TaskBubble>
		</>
	);
}
