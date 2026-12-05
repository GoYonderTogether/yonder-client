import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { Avatar, cn, ListGroup, ListRow, Segmented } from "@yonder/ui-components";
import { useBotStatus, useGoals, useItems, useMessages, useSchedules } from "@yonder/ui-data";
import { useShellChrome, useSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Activity, Bell, ChevronRight, ListTodo } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { GoalPanel } from "../goal-panel.tsx";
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
	onOpenIdentity,
}: {
	bot: ConversationMember;
	owner: boolean;
	primary: boolean;
	compact?: boolean;
	conversation: Conversation | undefined;
	contacts: readonly Member[];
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
	const [selected, setSelected] = useState<string>();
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
	const pending = owner ? pendingEntries(scopedItems, scopedGoals, status.data?.pending ?? []) : [];
	const current = selected ?? (pending.length ? "pending" : "activity");
	const appearance = compact ? "plain" : "card";
	const jump = (conversationId: string, messageId: string) => {
		if (conversationId === conversation?.id) {
			window.dispatchEvent(new CustomEvent("yonder:message-jump", { detail: { conversationId, messageId } }));
			if (compact || mode !== "wide") side.close();
		} else void navigate(`/messages/${encodeURIComponent(conversationId)}`, { state: { statusMessageId: messageId } });
	};
	const openSchedule = (id: string, title: string) =>
		side.push({
			key: `status-schedule:${id}`,
			title,
			content: <SchedulePanel scheduleId={id} />,
		});
	return (
		<div
			className={cn(
				"flex flex-col",
				compact ? "gap-[var(--spacing-3)]" : "gap-[var(--spacing-4)] px-[var(--spacing-4)] pb-[var(--spacing-4)]",
			)}
		>
			<button
				type="button"
				onClick={onOpenIdentity}
				className={cn(
					"flex min-w-0 items-center rounded-[var(--radius-card)] p-[var(--spacing-2)] text-start hover:bg-[var(--color-bg-hover)]",
					compact ? "me-[var(--control-sm)] gap-[var(--spacing-3)]" : "w-full gap-[var(--spacing-4)]",
				)}
				aria-label={t(owner ? "bots.settings" : "members.card.title")}
			>
				<Avatar
					name={bot.displayName}
					src={bot.avatarUrl}
					kind="bot"
					color={bot.avatarColor ?? "6"}
					size={compact ? 48 : 64}
				/>
				<span className="flex min-w-0 flex-1 flex-col gap-[var(--spacing-1)]">
					<span className="flex min-w-0 items-center gap-[var(--spacing-2)]">
						<span className={cn("truncate font-semibold", compact ? "text-body" : "text-h2")}>{bot.displayName}</span>
						{!compact ? (
							<span className="shrink-0 whitespace-nowrap rounded-full bg-[var(--color-bg-subtle)] px-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
								AI
							</span>
						) : null}
					</span>
					<span className="truncate text-caption text-[var(--color-text-secondary)]">@{bot.handle}</span>
				</span>
				<ChevronRight size={ICON_SIZE.sm} aria-hidden />
			</button>
			<Segmented
				aria-label={t("botStatus.title")}
				size="lg"
				raised
				value={current}
				onChange={setSelected}
				options={[
					{ value: "activity", label: <StatusIcon label={t("botStatus.activity")} Icon={Activity} /> },
					...(owner
						? [
								{
									value: "pending",
									label: <StatusIcon label={t("botStatus.pending")} Icon={ListTodo} count={pending.length} />,
								},
								{ value: "reminders", label: <StatusIcon label={t("botStatus.reminders")} Icon={Bell} /> },
							]
						: []),
				]}
			/>
			{current === "activity" ? (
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
			) : current === "pending" ? (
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
								else if (entry.kind === "visit")
									void navigate(`/messages/bot-visits/${encodeURIComponent(entry.conversationId)}`);
								else
									side.push({
										key: `status-goal:${entry.id}`,
										title: entry.title,
										content: <GoalPanel goalId={entry.id} />,
									});
							}}
						/>
					))}
					{!pending.length ? (
						<li className="p-[var(--spacing-4)] text-caption text-[var(--color-text-secondary)]">
							{t(
								status.isError || items.isError || goals.isError
									? "app.loadFailed"
									: status.isPending || (useFallbackItems && items.isPending) || goals.isPending
										? "app.loading"
										: "botStatus.noPending",
							)}
						</li>
					) : null}
				</ListGroup>
			) : (
				<Reminders
					appearance={appearance}
					plans={scopedPlans}
					loading={schedules.isPending}
					error={schedules.isError}
					openSchedule={openSchedule}
				/>
			)}
		</div>
	);
}

function StatusIcon({ label, Icon, count = 0 }: { label: string; Icon: typeof Activity; count?: number }) {
	return (
		<span className="relative inline-flex" title={count ? `${label} ${count}` : label}>
			<Icon size={ICON_SIZE.md} aria-hidden />
			<span className="sr-only">
				{label}
				{count ? ` ${count}` : ""}
			</span>
			{count ? (
				<span
					aria-hidden
					className="absolute -end-[var(--spacing-2)] -top-[var(--spacing-2)] rounded-full bg-[var(--color-accent)] px-[var(--spacing-1)] text-micro leading-none text-[var(--color-on-accent)]"
				>
					{count}
				</span>
			) : null}
		</span>
	);
}
