import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { Avatar, cn, ListGroup, ListRow } from "@yonder/ui-components";
import { useBotStatus, useGoals, useItems, useMessages, useSchedules } from "@yonder/ui-data";
import { useShellChrome, useSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { SchedulePanel } from "../schedule-panel.tsx";
import { ActivityList } from "./activity-list.tsx";
import { pendingEntries, Reminders } from "./status-lists.tsx";

export function BotStatusPanel({
	bot,
	owner,
	primary,
	compact = false,
	conversation,
	contacts,
	onDismiss,
	onOpenIdentity,
}: {
	bot: ConversationMember;
	owner: boolean;
	primary: boolean;
	compact?: boolean;
	conversation: Conversation | undefined;
	contacts: readonly Member[];
	onDismiss?: () => void;
	onOpenIdentity: () => void;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const side = useSidePanel();
	const { mode } = useShellChrome();
	const scope = conversation?.kind === "group" ? conversation.id : undefined;
	const goals = useGoals(owner);
	const schedules = useSchedules(owner);
	const history = useMessages(owner ? null : (conversation?.id ?? null));
	const cutoff = new Date();
	cutoff.setDate(cutoff.getDate() - 6);
	cutoff.setHours(0, 0, 0, 0);
	const status = useBotStatus(bot.memberId, scope, cutoff.toISOString(), owner);
	const useFallbackItems = owner && status.isSuccess && status.data.items === undefined;
	const items = useItems(primary && !scope ? null : bot.memberId, false, useFallbackItems);
	const { data: itemPages, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = items;
	const oldestLoaded = itemPages?.pages.at(-1)?.items.at(-1)?.startedAt;
	const cutoffMs = cutoff.getTime();
	useEffect(() => {
		if (
			useFallbackItems &&
			hasNextPage &&
			!isFetching &&
			!isFetchNextPageError &&
			(oldestLoaded === undefined || Date.parse(oldestLoaded) >= cutoffMs)
		)
			void fetchNextPage({ cancelRefetch: false });
	}, [useFallbackItems, hasNextPage, isFetching, isFetchNextPageError, oldestLoaded, cutoffMs, fetchNextPage]);
	const scopedItems = (status.data?.items ?? items.data?.pages.flatMap((page) => page.items) ?? []).filter(
		(item) => !scope || item.conversationId === scope,
	);
	const scopedGoals = (goals.data?.items ?? []).filter((goal) =>
		scope ? goal.conversationId === scope && goal.botId === bot.memberId : primary || goal.botId === bot.memberId,
	);
	const messages = history.data?.pages.flatMap((page) => page.items) ?? [];
	const scopedPlans = (schedules.data?.items ?? []).filter((plan) => {
		if (scope) return plan.conversationId === scope && (!plan.botId || plan.botId === bot.memberId);
		return (
			primary ||
			(plan.botId
				? plan.botId === bot.memberId
				: plan.conversationId === conversation?.id || scopedGoals.some((goal) => goal.id === plan.goalId))
		);
	});
	const pending = owner ? pendingEntries(scopedItems, status.data?.pending ?? []) : [];
	const appearance = compact ? "plain" : "card";
	const jump = (conversationId: string, messageId: string) => {
		if (conversationId === conversation?.id) {
			window.dispatchEvent(new CustomEvent("yonder:message-jump", { detail: { conversationId, messageId } }));
			if (onDismiss) onDismiss();
			else if (mode !== "wide") side.close();
		} else void navigate(`/messages/${encodeURIComponent(conversationId)}`, { state: { statusMessageId: messageId } });
	};
	const openSchedule = (id: string, title: string) => {
		const page = { key: `status-schedule:${id}`, title, content: <SchedulePanel scheduleId={id} /> };
		if (onDismiss) {
			onDismiss();
			side.open(page);
		} else side.push(page);
	};
	return (
		<div
			className={cn(
				"flex flex-col",
				compact ? "gap-[var(--spacing-3)]" : "gap-[var(--spacing-4)] px-[var(--spacing-4)] pb-[var(--spacing-4)]",
			)}
		>
			<h2 className="px-[var(--spacing-2)] text-body font-medium">{t("messages.recentActivity")}</h2>
			<ActivityList
				appearance={appearance}
				items={owner ? scopedItems : []}
				messages={messages}
				entries={status.data?.activity ?? []}
				currentConversationId={conversation?.id}
				plans={owner ? scopedPlans : []}
				bot={bot}
				owner={owner}
				primary={primary && !scope}
				contacts={contacts}
				visit={owner ? undefined : conversation?.visit}
				loading={
					(owner && ((useFallbackItems && items.isPending) || status.isPending)) ||
					(!owner && Boolean(conversation) && history.isPending)
				}
				error={(owner && (items.isError || status.isError)) || history.isError}
				openItem={(id) => void navigate(`/tasks/${encodeURIComponent(id)}`)}
				openMessage={jump}
				openSchedule={openSchedule}
				openHistory={() => void navigate("/tasks")}
			/>
			{pending.length ? (
				<details>
					<summary className="cursor-pointer px-[var(--spacing-2)] text-body text-[var(--color-text-secondary)]">
						{t("botStatus.pending")} · {pending.length}
					</summary>
					<ListGroup appearance={appearance}>
						{pending.map((entry) => (
							<ListRow
								key={entry.id}
								title={entry.label ? t(entry.label, { title: entry.title }) : entry.title || t("botStatus.pending")}
								subtitle={
									entry.expiresAt && Date.parse(entry.expiresAt) - Date.now() <= 3_600_000
										? t("botStatus.expiring", {
												count: Math.max(1, Math.ceil((Date.parse(entry.expiresAt) - Date.now()) / 60_000)),
											})
										: undefined
								}
								chevron
								onClick={() => {
									if (entry.kind === "item") void navigate(`/tasks/${encodeURIComponent(entry.id)}`);
									else if (entry.kind === "message") jump(entry.conversationId, entry.messageId);
									else void navigate(`/ai/visits/${encodeURIComponent(entry.conversationId)}`);
								}}
							/>
						))}
					</ListGroup>
				</details>
			) : null}
			{owner && scopedPlans.length ? (
				<Reminders appearance={appearance} plans={scopedPlans} openSchedule={openSchedule} />
			) : null}
			<button
				type="button"
				onClick={onOpenIdentity}
				aria-label={t(owner ? "bots.settings" : "members.card.title")}
				className="flex w-full min-w-0 items-center gap-[var(--spacing-2)] rounded-[var(--radius-control)] p-[var(--spacing-2)] text-start text-body hover:bg-[var(--color-bg-hover)]"
			>
				<Avatar name={bot.displayName} src={bot.avatarUrl} kind="bot" color={bot.avatarColor} size={32} />
				<span className="min-w-0 flex-1 truncate">{bot.displayName}</span>
				<span className="shrink-0 text-caption text-[var(--color-text-secondary)]">
					{t(owner ? "messages.botProfile" : "members.card.title")}
				</span>
				<ChevronRight size={ICON_SIZE.sm} aria-hidden />
			</button>
		</div>
	);
}
