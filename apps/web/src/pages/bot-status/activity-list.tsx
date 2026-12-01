import type {
	BotStatusEntry,
	ConversationMember,
	ConversationVisit,
	ItemSummary,
	Member,
	Message,
	Schedule,
} from "@yonder/protocol";
import { Button, cn, ListGroup, ListRow, ListValue } from "@yonder/ui-components";
import { useItem, useItemActions } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Bell, BookmarkCheck, ChevronDown, FileText, Layers, Square } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { supportsDesktopBrowser } from "../../lib/platform.ts";
import { observeTaskBrowserState, openTaskBrowserSession, type TaskBrowserSession } from "../../lib/task-browser.ts";
import { itemFailure, itemGroup, itemGroupKey, itemTimeLabel, localDay } from "../items-format.ts";
import { useMinute } from "../memory/memory-format.ts";
import { MemoryChangesPane } from "../memory-updated-line.tsx";
import { resultWord } from "../schedule-format.ts";

type Entry = {
	id: string;
	at: string;
	title: string;
	detail?: string | undefined;
	failed?: boolean;
	icon: ReactNode;
	open?: (() => void) | undefined;
};

export function ActivityList({
	items,
	messages,
	entries: serverEntries,
	currentConversationId,
	plans,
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
	openHistory,
}: {
	items: ItemSummary[];
	messages: Message[];
	entries: BotStatusEntry[];
	currentConversationId: string | undefined;
	plans: Schedule[];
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
	openHistory: () => void;
}) {
	const { t, i18n } = useTranslation();
	const side = useOptionalSidePanel();
	const [workViews, setWorkViews] = useState<readonly TaskBrowserSession[]>([]);
	useEffect(() => {
		if (!owner || !supportsDesktopBrowser()) return;
		return observeTaskBrowserState(({ sessions }) => setWorkViews(sessions));
	}, [owner]);
	const now = useMinute();
	const cutoff = new Date(now);
	cutoff.setDate(cutoff.getDate() - 6);
	cutoff.setHours(0, 0, 0, 0);
	const locale = i18n.language;
	const running = items.filter((item) => item.state === "running");
	const name = (id: string) =>
		primary
			? (contacts.find((contact) => contact.id === id)?.displayName ??
				(id === bot.memberId ? bot.displayName : undefined))
			: undefined;
	const entries: Entry[] = [];
	for (const item of items) {
		if (!item.endedAt || item.source === "schedule_run" || item.state === "running") continue;
		const result = item.failureReason
			? itemFailure(item.failureReason, locale).text
			: item.state === "cancelled"
				? t("tasks.itemStateCancelled")
				: item.result;
		entries.push({
			id: item.id,
			at: item.endedAt,
			title: item.title,
			detail: [name(item.botMemberId), result].filter(Boolean).join(" · "),
			failed: item.state === "failed",
			icon: <FileText size={ICON_SIZE.sm} aria-hidden />,
			open: () => openItem(item.id),
		});
	}
	for (const message of messages) {
		if (!owner && message.outwardRequest && !message.outwardRequest.result)
			entries.push({
				id: message.id,
				at: message.createdAt,
				title: t("botStatus.outward"),
				detail: message.body ?? undefined,
				icon: <FileText size={ICON_SIZE.sm} aria-hidden />,
				open: () => openMessage(message.conversationId, message.id),
			});
	}
	for (const row of serverEntries) {
		if (row.kind === "background") continue;
		let open =
			row.memoryChanges?.length && side
				? () =>
						side.push({
							key: `memory-change:${row.id}`,
							title: t("chat.memoryUpdated"),
							content: <MemoryChangesPane changes={row.memoryChanges ?? []} />,
						})
				: row.messageId
					? () => openMessage(row.conversationId, row.messageId ?? "")
					: undefined;
		let title = row.title ?? "";
		let detail = row.detail;
		if (row.kind === "schedule") {
			const plan = plans.find((plan) => plan.id === row.targetId);
			if (row.state === "reported" || row.state === "failed" || row.state === "skipped" || row.state === "missed")
				title = `${title} · ${resultWord(row.state, t, plan?.action)}`;
			detail = row.detail ? itemFailure(row.detail, locale).text : undefined;
			if (row.targetId) open = () => openSchedule(row.targetId ?? "", row.title ?? "");
		}

		if (row.kind === "reply") {
			const counts = new Map<string, number>();
			for (const label of row.labels ?? []) counts.set(label, (counts.get(label) ?? 0) + 1);
			const actions = [...counts].map(([action, count]) =>
				count > 1 ? t("botStatus.repeated", { action, count }) : action,
			);
			title = t("botStatus.reply", { actions: actions.join(t("botStatus.separator")) });
			if (row.conversationId !== currentConversationId && row.conversationTitle)
				title = `${row.conversationTitle} · ${title}`;
		} else if (row.kind === "grant")
			title = t(row.state === "granted" ? "botStatus.grantAllowed" : "botStatus.grantDeclined", { title });
		else if (row.kind === "visit")
			title = t(row.state === "approved" ? "botStatus.visitAllowed" : "botStatus.visitDeclined", { title });
		else if (row.kind === "memory") title = t("botStatus.changedMemory", { title });
		entries.push({
			id: row.id,
			at: row.at,
			title,
			detail: [name(row.botId), detail].filter(Boolean).join(" · "),
			failed: row.kind === "schedule" && row.state === "failed",
			icon:
				row.kind === "memory" ? (
					<BookmarkCheck size={ICON_SIZE.sm} aria-hidden />
				) : row.kind === "schedule" ? (
					<Bell size={ICON_SIZE.sm} aria-hidden />
				) : (
					<FileText size={ICON_SIZE.sm} aria-hidden />
				),
			open,
		});
	}
	const backgrounds = new Map<string, BotStatusEntry[]>();
	for (const row of serverEntries.filter((entry) => entry.kind === "background")) {
		const day = localDay(new Date(row.at));
		backgrounds.set(day, [...(backgrounds.get(day) ?? []), row]);
	}

	const recent = entries
		.filter((entry) => Date.parse(entry.at) >= cutoff.getTime())
		.sort((left, right) => right.at.localeCompare(left.at));
	const groups = ["today", "yesterday", "earlier"] as const;
	return (
		<>
			{error ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("app.loadFailed")}
				</p>
			) : null}
			{running.length ? (
				<ListGroup separate title={t("botStatus.running")}>
					{running.map((item) => {
						const workView = workViews.find(
							(view) => view.conversationId === item.conversationId && view.botId === item.botMemberId,
						);
						return (
							<RunningItem
								key={item.id}
								item={item}
								botName={name(item.botMemberId)}
								now={now}
								open={() => openItem(item.id)}
								workView={workView}
							/>
						);
					})}
				</ListGroup>
			) : null}
			{groups.map((group) => {
				const rows = recent.filter((row) => itemGroup(row.at, now) === group);
				const background = [...backgrounds].filter(([, list]) => list[0] && itemGroup(list[0].at, now) === group);
				return rows.length || background.length ? (
					<ListGroup separate key={group} title={t(itemGroupKey(group))}>
						{rows.map((row) => (
							<ListRow
								key={row.id}
								leading={row.icon}
								title={row.title}
								wrapTitle
								subtitle={
									row.detail ? (
										<span className={cn(row.failed && "text-[var(--color-danger)]")}>{row.detail}</span>
									) : undefined
								}
								trailing={itemTimeLabel(row.at, locale)}
								chevron={Boolean(row.open)}
								disabled={!row.open}
								onClick={row.open}
							/>
						))}
						{background.map(([day, list]) => (
							<BackgroundRows key={day} rows={list} />
						))}
					</ListGroup>
				) : null;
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
			{!running.length && !recent.length && !backgrounds.size && !visit && !error ? (
				<p className="text-center text-caption text-[var(--color-text-secondary)]">
					{t(loading ? "app.loading" : "botStatus.noActivity")}
				</p>
			) : null}
			{owner && (recent.length > 0 || backgrounds.size > 0) ? (
				<Button variant="link" size="sm" className="self-start" onClick={openHistory}>
					{t("botStatus.older")}
				</Button>
			) : null}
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
	const { cancel } = useItemActions();
	const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(item.startedAt)) / 60_000));
	const description = [
		botName,
		detail.data?.activity?.currentLabel,
		t(minutes ? "botStatus.minutes" : "botStatus.justStarted", { count: minutes }),
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<li className="border-b border-[var(--color-border-subtle)] last:border-b-0">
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
				{detail.data?.cancellable ? (
					<button
						type="button"
						title={t("botStatus.stopTask")}
						aria-label={t("botStatus.stopTask")}
						className="inline-flex size-[var(--control-sm)] shrink-0 items-center justify-center rounded-full bg-[var(--color-accent-subtle)] text-[var(--color-avatar-1-fg)] hover:bg-[var(--color-bg-hover)] disabled:opacity-[var(--opacity-disabled)]"
						disabled={cancel.isPending}
						onClick={() => cancel.mutate(item.id)}
					>
						<Square size={ICON_SIZE.sm} fill="currentColor" aria-hidden />
					</button>
				) : null}
			</div>
			{cancel.isError ? (
				<p role="alert" className="px-[var(--spacing-3)] text-caption text-[var(--color-danger)]">
					{t("tasks.itemCancelFailed")}
				</p>
			) : null}
		</li>
	);
}

function BackgroundRows({ rows }: { rows: BotStatusEntry[] }) {
	const { t, i18n } = useTranslation();
	const [open, setOpen] = useState(false);
	const side = useOptionalSidePanel();
	return (
		<>
			<ListRow
				title={t("botStatus.background", { count: rows.length })}
				leading={<Layers size={ICON_SIZE.sm} aria-hidden />}
				chevron={!open}
				trailing={open ? <ChevronDown size={ICON_SIZE.sm} aria-hidden /> : undefined}
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			/>
			{open
				? rows.map((row) => (
						<ListRow
							key={row.id}
							disabled={!row.memoryChanges?.length || !side}
							chevron={Boolean(row.memoryChanges?.length && side)}
							onClick={() =>
								side?.push({
									key: `memory-change:${row.id}`,
									title: t("chat.memoryUpdated"),
									content: <MemoryChangesPane changes={row.memoryChanges ?? []} />,
								})
							}
							title={t(`botStatus.backgroundWork.${row.title}`, { defaultValue: t("botStatus.automaticWork") })}
							trailing={itemTimeLabel(row.at, i18n.language)}
							subtitle={
								row.state === "completed" ? (
									row.detail || t("botStatus.completed")
								) : row.state === "cancelled" ? (
									t("tasks.itemStateCancelled")
								) : (
									<span className="text-[var(--color-danger)]">
										{itemFailure(row.detail ?? null, i18n.language).text}
									</span>
								)
							}
						/>
					))
				: null}
		</>
	);
}
