import type { ItemDetail } from "@yonder/protocol";
import { SidePageActions } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, MessageCircle } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { activityState } from "./bot-status/activity-item.ts";
import { ItemCheck } from "./bot-status/item-check.tsx";
import { itemLatestSummary, itemUpdates, useItemMarks } from "./item-updates.ts";
import { MessageContent } from "./message-content.tsx";
import { messagePreview } from "./message-preview.ts";
import { taskStatement } from "./task-brief.ts";
import { isReadingTask } from "./task-reading.tsx";

const pageSize = 5;
const updateState = {
	completed: "questionCards.done",
	running: "tasks.itemStateRunning",
	waiting_user: "tasks.needsYou",
	upcoming: "tasks.progressUpcoming",
	failed: "tasks.itemStateFailed",
} as const;

// History belongs to the user-facing item, never to a single execution or its tool calls.
export function TaskProgress({
	item,
	showTitle = true,
	onShowMessages,
}: {
	item: ItemDetail & { updatedAt?: string };
	showTitle?: boolean;
	onShowMessages?: (() => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const updates = itemUpdates(item);
	const title = item.briefTitle?.trim() || messagePreview(item.title);
	const waiting = isReadingTask(item) && item.state === "waiting_user";
	const pending = waiting ? item.result?.trim() : undefined;
	const summary =
		itemLatestSummary(item, locale) ??
		(item.state === "running" ? taskStatement(item.activity?.currentLabel, item.title) : null);
	// A waiting report can carry both verified progress and the only copy of the question.
	const report =
		pending &&
		pending !== item.title.trim() &&
		pending !== summary &&
		(!summary || taskStatement(pending, item.title) !== summary)
			? pending
			: null;
	const marks = useItemMarks(item);
	const [open, setOpen] = useState(true);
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

	const state = waiting ? null : activityState(item);
	const latest = [item.updatedAt, item.endedAt].find((at): at is string =>
		Boolean(at && Number.isFinite(Date.parse(at))),
	);
	const stamp =
		latest &&
		new Intl.DateTimeFormat(locale, {
			month: "numeric",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		}).format(new Date(latest));
	const marked = marks.marked();
	const label = t("tasks.progressTitle");
	const line =
		"relative flex gap-[var(--spacing-2)] pb-[var(--spacing-4)] last:pb-0 before:absolute before:top-[26px] before:bottom-[4px] before:left-[15px] before:w-[2px] before:rounded-full before:bg-[var(--color-border-default)] last:before:hidden";
	const header = (
		<>
			{onShowMessages && (
				<SidePageActions placement="title">
					<button
						type="button"
						onClick={onShowMessages}
						className="inline-flex shrink-0 items-center gap-[var(--spacing-1)] text-caption [[data-side-title-actions]_&]:hidden"
					>
						<MessageCircle size={ICON_SIZE.sm} aria-hidden />
						{t("tasks.relatedMessages")}
					</button>
					<div className="ms-auto">
						<ItemCheck title={item.title} state={item.state} marked={marked} onToggle={() => marks.toggle()} />
					</div>
				</SidePageActions>
			)}
			<header className="flex flex-col gap-[var(--spacing-2)]">
				{showTitle && (
					<h2 title={item.briefTitle ? item.title : undefined} className="text-body font-medium wrap-anywhere">
						{title}
					</h2>
				)}
				<p className="text-body text-[var(--color-text-secondary)] wrap-anywhere">
					{marked && <span>{t("tasks.progressMarked")} · </span>}
					{state && <span>{t(state)}</span>}
					{latest && (
						<>
							{state && " · "}
							<time className="whitespace-nowrap tabular-nums" dateTime={latest}>
								{stamp}
							</time>
						</>
					)}
					{summary &&
						summary !== title &&
						summary !== item.title &&
						!report?.includes(summary) &&
						summary !== (state && t(state)) && (
							<span>
								{(state || latest) && " · "}
								{summary}
							</span>
						)}
				</p>

				{report && (
					<div className="mt-[var(--spacing-2)] text-body wrap-anywhere">
						<MessageContent body={report} />
					</div>
				)}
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
			</header>
		</>
	);
	if (waiting && !updates.length) return header;
	return (
		<>
			{header}
			<section className="border-t border-[var(--color-border-default)] pt-[var(--spacing-4)]">
				<button
					type="button"
					aria-expanded={open}
					aria-controls={listId}
					className="group flex min-h-[var(--hit-target)] w-full items-center gap-[var(--spacing-2)] text-body font-medium"
					onClick={() => setOpen(!open)}
				>
					{label}
					<ChevronDown
						size={ICON_SIZE.sm}
						aria-hidden
						className={open ? "text-[var(--color-text-tertiary)]" : "-rotate-90 text-[var(--color-text-secondary)]"}
					/>
				</button>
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
					{!updates.length && state && (
						<li className={line}>
							<div className="flex size-8 shrink-0 items-center justify-center">
								<ItemCheck state={item.state} title={t(state)} marked={false} />
							</div>
							<h3 className="pt-[var(--spacing-1)] text-body font-medium">
								{latest ? (
									<time dateTime={latest} title={stamp}>
										{t(state)}
									</time>
								) : (
									t(state)
								)}
							</h3>
						</li>
					)}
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
		</>
	);
}
