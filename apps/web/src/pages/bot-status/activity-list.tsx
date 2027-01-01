import type {
	BotStatusEntry,
	ConversationMember,
	ConversationVisit,
	ItemSummary,
	Member,
	MemoryUpdateChange,
	Message,
	TaskIconId,
} from "@yonder/protocol";
import { EmptyState, InlineError, ListGroup, ListValue, LoadingRow, TaskIcon } from "@yonder/ui-components";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { cleanSummary, itemFailure, itemGroup, itemGroupKey, itemTimeLabel, localDay } from "../items-format.ts";
import { useMinute } from "../memory/memory-format.ts";
import { messagePreview } from "../message-preview.ts";
import { resultWord } from "../schedule-format.ts";
import { activityIcon } from "./activity-item.ts";
import { ItemGroups, type PendingAction } from "./item-groups.tsx";

type CardEntry = {
	id: string;
	at: string;
	title: string;
	iconId?: TaskIconId | undefined;
	detail?: string | undefined;
	label?: string | undefined;
	open?: (() => void) | undefined;
};

export function ActivityList({
	viewKey,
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
	viewKey?: string;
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
	openItem: (item: ItemSummary) => void;
	openMessage: (conversationId: string, messageId: string) => void;
	openSchedule: (entry: BotStatusEntry) => void;
	openChanges: (row: BotStatusEntry) => void;
	openVisit: (id: string) => void;
	loadOlder: (() => void) | undefined;
	loadingOlder: boolean;
	olderError: boolean;
}) {
	const { t, i18n } = useTranslation();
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
	const actions: PendingAction[] = [];
	const actionIds = new Set<string>();
	const runIds = new Set<string>();
	// A visit in the item feed is an outward request. An incoming visitor has its own ID and approval.
	for (const entry of pending) {
		if (!entry.messageId && entry.kind !== "visit") continue;
		const id = JSON.stringify([entry.botId, entry.kind, entry.id]);
		const left = entry.expiresAt ? Date.parse(entry.expiresAt) - now.getTime() : Infinity;
		if (left <= 0 || actionIds.has(id)) continue;
		actionIds.add(id);
		const title = entry.title || t("botStatus.pending");
		actions.push({
			entry,
			title:
				entry.kind === "visit"
					? t("botStatus.visitPending", { title })
					: entry.kind === "grant"
						? t("botStatus.grantPending", { title })
						: title,
			label: left <= 3600000 ? t("botStatus.expiring", { count: Math.ceil(left / 60000) }) : t("tasks.needsYou"),
			open:
				entry.kind === "visit"
					? () => openVisit(entry.conversationId)
					: () => openMessage(entry.conversationId, entry.messageId ?? ""),
		});
	}
	// The live response precedes cached history. An older copy must never override it.
	const seenItems = new Set<string>();
	const tasks = items.filter((item) => {
		const id = JSON.stringify([item.botMemberId, item.source, item.id]);
		if (seenItems.has(id)) return false;
		seenItems.add(id);
		if (item.source === "schedule_run") runIds.add(JSON.stringify([item.botMemberId, item.id]));
		return (
			!item.archived &&
			!(
				item.source === "visit" &&
				item.state === "waiting_user" &&
				actionIds.has(JSON.stringify([item.botMemberId, "outward", item.id]))
			) &&
			!(item.state === "completed" && !item.endedAt)
		);
	});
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
	const changesByDay = new Map<string, { event: BotStatusEntry; files: Map<string, MemoryUpdateChange> }>();
	const latestSchedule = new Map<string, CardEntry>();
	for (const row of entries) {
		if (actionIds.has(JSON.stringify([row.botId, row.kind, row.id]))) continue;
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
		const open = row.memoryChanges?.length
			? () => openChanges(row)
			: row.messageId
				? () => openMessage(row.conversationId, row.messageId ?? "")
				: undefined;
		let title = row.title ?? "";
		let detail = row.detail;
		let label = name(row.botId);
		if (row.kind === "schedule") {
			title = messagePreview(title);
			if (!title || row.state === "skipped" || row.state === "quiet") continue;
			const key = JSON.stringify([row.botId, row.targetId ? "plan" : "run", row.targetId || row.id]);
			const previous = latestSchedule.get(key);
			if (previous && Date.parse(previous.at) >= Date.parse(row.at)) continue;
			if (row.state === "running") label = [label, t("tasks.itemStateRunning")].filter(Boolean).join(" · ");
			else if (row.state === "reported" || row.state === "failed" || row.state === "missed")
				label = [label, resultWord(row.state, t)].filter(Boolean).join(" · ");
			latestSchedule.set(key, {
				iconId: activityIcon({ ...row, title }),
				id: JSON.stringify([row.botId, row.id]),
				at: row.at,
				title,
				detail: row.detail ? itemFailure(row.detail, locale).text : undefined,
				label,
				open: () => openSchedule(row),
			});
			continue;
		} else if (row.kind === "reply") {
			// Tool labels are operational history. Keep only a human-readable reply.
			title = row.conversationTitle || title || row.detail || "";
			if (title === row.detail) detail = undefined;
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
		if (title)
			cards.push({
				id: `${row.kind}:${row.id}`,
				at: row.at,
				title,
				detail,
				label,
				open,
			});
	}
	// Suppress only the actual firing, after selecting the newest per plan. Never revive an older one.
	for (const card of latestSchedule.values()) if (!runIds.has(card.id)) cards.push(card);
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
	const hasItems = tasks.length > 0 || actions.length > 0;
	let lastDay = "";
	return (
		<>
			{error ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("app.loadFailed")}
				</p>
			) : null}
			{hasItems && (
				<ItemGroups
					key={`${bot.memberId}:${viewKey}`}
					items={tasks}
					actions={actions}
					botId={`${bot.memberId}:${viewKey}`}
					name={name}
					openItem={openItem}
				/>
			)}
			<div className="flex min-w-0 flex-col">
				{hasItems && cards.length > 0 && (
					<h2 className="border-t border-[var(--color-border-subtle)] pt-[var(--spacing-3)] text-h3 font-semibold">
						{t("tasks.activityOther")}
					</h2>
				)}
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
								<h3 className="pt-[var(--spacing-3)] pb-[var(--spacing-1)] px-[var(--spacing-2)] text-caption font-medium text-[var(--color-text-secondary)]">
									{date}
								</h3>
							) : null}
							<Element
								type={row.open ? "button" : undefined}
								className="flex w-full items-start gap-[var(--spacing-2)] rounded-[var(--radius-control)] px-[var(--spacing-2)] py-[var(--spacing-3)] text-start enabled:hover:bg-[var(--color-bg-hover)]"
								onClick={row.open}
							>
								{row.iconId && (
									<span className="shrink-0">
										<TaskIcon variant="soft" title={row.title} iconId={row.iconId} />
									</span>
								)}
								<span className="flex min-w-0 flex-1 flex-col gap-[var(--spacing-1)]">
									<span className="flex items-baseline gap-[var(--spacing-2)]">
										<span className="line-clamp-2 min-w-0 flex-1 text-body font-medium wrap-anywhere">{row.title}</span>
										{row.label ? (
											<span className="max-w-[38%] truncate text-caption text-[var(--color-text-secondary)]">
												{row.label}
											</span>
										) : null}

										<time
											dateTime={row.at}
											className="shrink-0 text-caption tabular-nums text-[var(--color-text-tertiary)]"
										>
											{itemTimeLabel(row.at, locale)}
										</time>
									</span>
									{row.detail ? (
										<span className="line-clamp-2 text-body text-[var(--color-text-secondary)] wrap-anywhere">
											{row.detail}
										</span>
									) : null}
								</span>
							</Element>
						</div>
					);
				})}
			</div>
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
			) : !cards.length && !hasItems && !visit && !error && !loadOlder ? (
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
