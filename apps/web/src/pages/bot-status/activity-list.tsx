import type {
	BotStatusEntry,
	ConversationMember,
	ConversationVisit,
	ItemSummary,
	Member,
	MemoryUpdateChange,
	Message,
} from "@yonder/protocol";
import { Button, Card, EmptyState, InlineError, ListGroup, ListValue, LoadingRow } from "@yonder/ui-components";
import { useItem } from "@yonder/ui-data";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { supportsDesktopBrowser } from "../../lib/platform.ts";
import { observeTaskBrowserState, openTaskBrowserSession, type TaskBrowserSession } from "../../lib/task-browser.ts";
import { cleanSummary, itemFailure, itemGroup, itemGroupKey, itemTimeLabel, localDay } from "../items-format.ts";
import { useMinute } from "../memory/memory-format.ts";
import { resultWord } from "../schedule-format.ts";

type CardEntry = {
	id: string;
	at: string;
	title: string;
	detail?: string | undefined;
	label?: string | undefined;
	open?: (() => void) | undefined;
};

export function ActivityList({
	items,
	pending,
	messages,
	entries,
	currentConversationId,
	bot,
	contacts,
	primary,
	owner,
	visit,
	loading,
	error,
	openItem,
	openMessage,
	openSchedule,
	openChanges,
	openVisit,
	loadOlder,
	loadingOlder,
	olderError,
}: {
	items: ItemSummary[];
	pending: BotStatusEntry[];
	messages: Message[];
	entries: BotStatusEntry[];
	currentConversationId: string | undefined;
	bot: ConversationMember;
	contacts: readonly Member[];
	primary: boolean;
	owner: boolean;
	visit: ConversationVisit | null | undefined;
	loading: boolean;
	error: boolean;
	openItem: (id: string) => void;
	openMessage: (conversationId: string, messageId: string) => void;
	openSchedule: (id: string, title: string) => void;
	openChanges: (row: BotStatusEntry) => void;
	openVisit: (id: string) => void;
	loadOlder: (() => void) | undefined;
	loadingOlder: boolean;
	olderError: boolean;
}) {
	const { t, i18n } = useTranslation();
	const [workViews, setWorkViews] = useState<readonly TaskBrowserSession[]>([]);
	useEffect(() => {
		if (!owner || !supportsDesktopBrowser()) return;
		return observeTaskBrowserState(({ sessions }) => setWorkViews(sessions));
	}, [owner]);
	const more = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const sentinel = more.current;
		if (!loadOlder || !sentinel || loadingOlder || olderError || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(
			(records) => {
				if (records.some((row) => row.isIntersecting)) {
					observer.disconnect();
					loadOlder();
				}
			},
			{ rootMargin: "120px" },
		);
		observer.observe(sentinel);
		return () => observer.disconnect();
	}, [loadOlder, loadingOlder, olderError]);
	const now = useMinute();
	const locale = i18n.language;
	const name = (id: string) =>
		primary && id !== bot.memberId ? contacts.find((contact) => contact.id === id)?.displayName : undefined;
	const cards: CardEntry[] = [];
	const running = items.filter((item) => item.state === "running");
	for (const item of items) {
		const waiting = item.state === "waiting_user" && item.source !== "visit";
		if (
			!waiting &&
			(!item.endedAt || item.state !== "completed" || item.source === "schedule_run" || !item.result?.trim())
		)
			continue;
		const detail = waiting ? item.waitingReason || item.result : item.result;
		cards.push({
			id: `task:${item.id}`,
			at: item.endedAt ?? item.startedAt,
			title: item.title,
			detail: detail && detail !== item.title ? cleanSummary(detail, 140) : undefined,
			label: waiting ? t("tasks.needsYou") : name(item.botMemberId),
			open: () => openItem(item.id),
		});
	}
	if (!owner)
		for (const m of messages) {
			if (m.outwardRequest && !m.outwardRequest.result)
				cards.push({
					id: m.id,
					at: m.createdAt,
					title: t("botStatus.outward"),
					detail: m.body ?? undefined,
					open: () => openMessage(m.conversationId, m.id),
				});
		}
	for (const entry of pending) {
		if (!entry.messageId && entry.kind !== "visit") continue;
		const title = entry.title || t("botStatus.pending");
		const left = entry.expiresAt ? Date.parse(entry.expiresAt) - now.getTime() : Infinity;
		cards.push({
			id: `pending:${entry.id}`,
			at: entry.at,
			title:
				entry.kind === "visit"
					? t("botStatus.visitPending", { title })
					: entry.kind === "grant"
						? t("botStatus.grantPending", { title })
						: title,
			label:
				left > 0 && left <= 3600000 ? t("botStatus.expiring", { count: Math.ceil(left / 60000) }) : t("tasks.needsYou"),
			open:
				entry.kind === "visit"
					? () => openVisit(entry.conversationId)
					: () => openMessage(entry.conversationId, entry.messageId ?? ""),
		});
	}
	const changesByDay = new Map<string, { event: BotStatusEntry; files: Map<string, MemoryUpdateChange> }>();
	for (const row of entries) {
		if (row.kind === "background") {
			if (!row.memoryChanges?.length) continue;
			const day = localDay(new Date(row.at));
			const group = changesByDay.get(day) ?? { event: row, files: new Map<string, MemoryUpdateChange>() };
			for (const change of row.memoryChanges) {
				const previous = group.files.get(change.path);
				group.files.set(
					change.path,
					previous
						? {
								...(change.version > previous.version ? change : previous),
								previousVersion: Math.min(change.previousVersion, previous.previousVersion),
							}
						: change,
				);
			}
			changesByDay.set(day, group);
			continue;
		}
		let open = row.memoryChanges?.length
			? () => openChanges(row)
			: row.messageId
				? () => openMessage(row.conversationId, row.messageId ?? "")
				: undefined;
		let title = row.title ?? "";
		let detail = row.detail;
		let label = name(row.botId);
		if (row.kind === "schedule") {
			if (row.state === "skipped" || row.state === "quiet") continue;
			if (row.state === "reported" || row.state === "failed" || row.state === "missed")
				label = resultWord(row.state, t);
			detail = row.detail ? itemFailure(row.detail, locale).text : undefined;
			if (row.targetId) open = () => openSchedule(row.targetId ?? "", title);
		} else if (row.kind === "reply") {
			const actions = [...new Set(row.labels)].filter(Boolean).join(t("botStatus.separator"));
			title = actions || row.conversationTitle || title;
			if (row.conversationId !== currentConversationId && row.conversationTitle) label = row.conversationTitle;
			detail = detail ? cleanSummary(detail, 140) : undefined;
		} else if (row.kind === "grant")
			title = t(row.state === "granted" ? "botStatus.grantAllowed" : "botStatus.grantDeclined", { title });
		else if (row.kind === "visit")
			title = t(row.state === "approved" ? "botStatus.visitAllowed" : "botStatus.visitDeclined", { title });
		else if (row.kind === "memory")
			title = t("botStatus.changedMemory", {
				title: title.includes("/") ? row.memoryChanges?.[0]?.title || title : title,
			});
		if (title) cards.push({ id: `${row.kind}:${row.id}`, at: row.at, title, detail, label, open });
	}
	for (const [day, { event, files }] of changesByDay) {
		const memoryChanges = [...files.values()];
		cards.push({
			id: `changes:${day}`,
			at: event.at,
			title: t("chat.memoryUpdated"),
			detail: memoryChanges.map((change) => change.title || change.path).join(t("botStatus.separator")),
			open: () => openChanges({ ...event, memoryChanges }),
		});
	}
	cards.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
	const dates = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric" });
	let lastDay = "";
	return (
		<>
			{error ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("app.loadFailed")}
				</p>
			) : null}
			{running.length ? (
				<ul className="flex flex-col gap-[var(--spacing-2)]">
					{running.map((item) => (
						<RunningItem
							key={item.id}
							item={item}
							botName={name(item.botMemberId)}
							now={now}
							open={() => openItem(item.id)}
							workView={workViews.find(
								(view) => view.conversationId === item.conversationId && view.botId === item.botMemberId,
							)}
						/>
					))}
				</ul>
			) : null}
			{cards.map((row) => {
				const instant = new Date(row.at);
				const day = localDay(instant);
				const heading = day !== lastDay;
				lastDay = day;
				const group = itemGroup(row.at, now);
				const date =
					group !== "earlier"
						? t(itemGroupKey(group))
						: instant.getFullYear() === now.getFullYear()
							? dates.format(instant)
							: instant.toLocaleDateString(locale);
				const Element = row.open ? "button" : "div";
				return (
					<div key={row.id}>
						{heading ? (
							<h3 className="mb-[var(--spacing-2)] px-[var(--spacing-1)] text-caption font-medium text-[var(--color-text-secondary)]">
								{date}
							</h3>
						) : null}
						<Element
							type={row.open ? "button" : undefined}
							className="block w-full rounded-[var(--radius-card)] text-start"
							onClick={row.open}
						>
							<Card
								variant={row.open ? "interactive" : "plain"}
								className="flex flex-col gap-[var(--spacing-1)] px-[var(--spacing-4)] py-[var(--spacing-3)]"
							>
								<span className="flex items-baseline gap-[var(--spacing-3)]">
									<span className="line-clamp-2 min-w-0 flex-1 text-body font-medium wrap-anywhere">{row.title}</span>
									<time
										dateTime={row.at}
										className="shrink-0 text-caption tabular-nums text-[var(--color-text-tertiary)]"
									>
										{itemTimeLabel(row.at, locale)}
									</time>
								</span>
								{row.detail ? (
									<span className="line-clamp-3 text-body text-[var(--color-text-secondary)] wrap-anywhere">
										{row.detail}
									</span>
								) : null}
								{row.label ? (
									<span className="text-caption text-[var(--color-text-secondary)]">{row.label}</span>
								) : null}
							</Card>
						</Element>
					</div>
				);
			})}
			{visit && (visit.state === "trial" || visit.state === "self_pay" || visit.state === "host_pay") ? (
				<ListGroup>
					{visit.state === "trial" ? (
						<ListValue
							title={t("botStatus.trialRemaining", { count: Math.max(0, visit.trialLimit - visit.trialSent) })}
							value={t("botStatus.hostPays")}
						/>
					) : (
						<ListValue title={t(visit.state === "host_pay" ? "botStatus.hostPays" : "botStatus.selfPays")} value="" />
					)}
				</ListGroup>
			) : null}
			{loadingOlder || loading ? (
				<LoadingRow label={t("app.loading")} />
			) : !cards.length && !running.length && !visit && !error && !loadOlder ? (
				<EmptyState variant="inline" title={t("botStatus.noActivity")} />
			) : null}
			{olderError && loadOlder ? (
				<InlineError onRetry={() => loadOlder()} retryLabel={t("app.retry")}>
					{t("app.loadFailed")}
				</InlineError>
			) : null}
			{loadOlder ? <div ref={more} aria-hidden className="h-px" /> : null}
		</>
	);
}
function RunningItem({
	item,
	botName,
	now,
	open,
	workView,
}: {
	item: ItemSummary;
	botName?: string | undefined;
	now: Date;
	open: () => void;
	workView: TaskBrowserSession | undefined;
}) {
	const { t } = useTranslation();
	const detail = useItem(item.id);
	const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(item.startedAt)) / 60_000));
	const description = [
		botName,
		detail.data?.activity?.currentLabel,
		t(minutes ? "botStatus.minutes" : "botStatus.justStarted", { count: minutes }),
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<li className="rounded-[var(--radius-card)] bg-[var(--color-bg-card)]">
			<div className="flex items-center gap-[var(--spacing-2)] px-[var(--spacing-3)]">
				<button
					type="button"
					className="flex min-h-[var(--row-height)] min-w-0 flex-1 items-center gap-[var(--spacing-3)] py-[var(--spacing-2)] text-start"
					onClick={open}
				>
					<span aria-hidden className="size-[var(--spacing-2)] shrink-0 rounded-full bg-[var(--color-accent)]" />
					<span className="flex min-w-0 flex-col">
						<span className="truncate text-body font-medium">{item.title}</span>
						<span className="truncate text-caption text-[var(--color-text-secondary)]">{description}</span>
					</span>
				</button>
				{workView ? (
					<Button size="sm" onClick={() => openTaskBrowserSession(workView)}>
						{t("botStatus.viewWork")}
					</Button>
				) : null}
			</div>
		</li>
	);
}
