import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { Avatar, Button, cn, ListGroup, ListRow, Segmented } from "@yonder/ui-components";
import { useBotSoul, useBotStatus, useItems, useMessages } from "@yonder/ui-data";
import { type SidePage, useShellChrome, useSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight, MessageCircle, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { BotName } from "../../features/members/bots/bot-name.tsx";
import { MemoryChangesPane } from "../memory-updated-line.tsx";
import { SchedulePanel } from "../schedule-panel.tsx";
import { ActivityList } from "./activity-list.tsx";

export function BotStatusPanel({
	bot,
	owner,
	defaultBot,
	compact = false,
	statusText,
	conversation,
	contacts,
	onDismiss,
	onOpenIdentity,
	onChangePreferences,
}: {
	bot: ConversationMember;
	owner: boolean;
	defaultBot: Member | undefined;
	compact?: boolean;
	statusText?: string | undefined;
	conversation: Conversation | undefined;
	contacts: readonly Member[];
	onDismiss?: () => void;
	onOpenIdentity: () => void;
	onChangePreferences?: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const side = useSidePanel();
	const { mode, desktop } = useShellChrome();
	const full = compact && !desktop;
	const [preferences, setPreferences] = useState(false);
	const primary = bot.memberId === defaultBot?.id;
	const scope = conversation?.kind === "group" ? conversation.id : undefined;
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
	const older = status.older ?? [];
	const cursor = older.length ? older.at(-1)?.nextBefore : status.data?.nextBefore;
	// Pending tasks can predate the loaded window. Keep them on their actual day.
	const threshold = cursor ? Date.parse(cursor) : -Infinity;
	const scopedItems = [
		...(status.data?.items ?? items.data?.pages.flatMap((page) => page.items) ?? []),
		...older.flatMap((page) => page.items ?? []),
	].filter(
		(item) =>
			(!scope || item.conversationId === scope) &&
			(item.state !== "waiting_user" || Date.parse(item.endedAt ?? item.startedAt) >= threshold),
	);
	const messages = history.data?.pages.flatMap((page) => page.items) ?? [];
	// Full-screen status already has its own browser Back entry.
	const visit = (path: string, state?: { statusMessageId: string }) => void navigate(path, { replace: full, state });
	const openItem = (id: string) => visit(`/tasks/${encodeURIComponent(id)}`);
	const jump = (conversationId: string, messageId: string) => {
		if (conversationId === conversation?.id) {
			window.dispatchEvent(new CustomEvent("yonder:message-jump", { detail: { conversationId, messageId } }));
			if (onDismiss) onDismiss();
			else if (mode !== "wide") side.close();
		} else visit(`/messages/${encodeURIComponent(conversationId)}`, { statusMessageId: messageId });
	};
	const openPanel = (page: SidePage) => {
		if (onDismiss) {
			onDismiss();
			side.open(page);
		} else side.push(page);
	};
	const openSchedule = (id: string, title: string) =>
		openPanel({ key: `status-schedule:${id}`, title, content: <SchedulePanel scheduleId={id} /> });
	return (
		<div
			className={cn(
				"flex flex-col",
				full && "mx-auto min-h-0 w-full max-w-[var(--width-reading)] flex-1",
				compact ? "gap-[var(--spacing-3)]" : "gap-[var(--spacing-4)] px-[var(--spacing-4)] pb-[var(--spacing-4)]",
			)}
		>
			<button
				type="button"
				onClick={onOpenIdentity}
				aria-label={t(owner ? "bots.settings" : "members.card.title")}
				className={cn(
					"flex min-w-0 items-center gap-[var(--spacing-2)] rounded-[var(--radius-control)] p-[var(--spacing-2)] text-body hover:bg-[var(--color-bg-hover)]",
					full
						? "mx-auto max-w-[calc(100%_-_2*var(--control-lg))] shrink-0 flex-col gap-[var(--spacing-1)]!"
						: "w-full text-start",
				)}
			>
				<span data-reveal-target={full || undefined} className="relative inline-flex shrink-0">
					<Avatar
						name={bot.displayName}
						src={bot.avatarUrl}
						kind="bot"
						color={bot.avatarColor}
						size={full ? 48 : 32}
						presence={full && primary ? (statusText ? "working" : "idle") : undefined}
						className={cn(full && "size-14! rounded-full!")}
					/>
					{full && owner ? (
						<span
							aria-hidden
							className="glass-control absolute -bottom-[var(--spacing-1)] -end-[var(--spacing-1)] grid size-[var(--icon-lg)] place-items-center [[inert]_&]:invisible [[data-revealing]_&]:invisible"
						>
							<Pencil size={ICON_SIZE.sm} />
						</span>
					) : null}
				</span>
				<span className={cn("min-w-0 max-w-full truncate", full ? "text-h3 font-semibold" : "flex-1")}>
					{primary ? (
						<BotName name={bot.displayName} ownedBot={defaultBot} compact={full ? "header" : "list"} />
					) : (
						bot.displayName
					)}
				</span>
				<span
					className={cn(
						"flex shrink-0 items-center text-caption text-[var(--color-text-secondary)]",
						full && "sr-only",
					)}
				>
					{t(owner ? "messages.botProfile" : "members.card.title")}
					<ChevronRight size={ICON_SIZE.sm} aria-hidden />
				</span>
			</button>
			{onChangePreferences && (
				<Segmented
					aria-label={t("botStatus.title")}
					size="page"
					className="shrink-0"
					value={preferences ? "preferences" : "activity"}
					options={[
						{ value: "activity", label: t("botStatus.activity") },
						{ value: "preferences", label: t("botStatus.preferences") },
					]}
					onChange={(value) => setPreferences(value === "preferences")}
				/>
			)}
			<div
				key={preferences ? "preferences" : "activity"}
				data-bot-status-scroll={full || undefined}
				className={
					full
						? "flex min-h-0 flex-1 flex-col gap-[var(--spacing-3)] overflow-y-auto overscroll-contain pb-[calc(var(--spacing-6)+var(--safe-area-bottom,env(safe-area-inset-bottom)))] [&>*]:shrink-0"
						: "contents"
				}
			>
				{onChangePreferences && preferences ? (
					<BotPreferences
						botId={bot.memberId}
						onAsk={onChangePreferences}
						onSettings={full ? onOpenIdentity : undefined}
					/>
				) : (
					<>
						{statusText ? (
							<p
								role="status"
								className={cn(
									"text-body text-[var(--color-text-secondary)] wrap-anywhere",
									full ? "text-center" : "px-[var(--spacing-2)]",
								)}
							>
								{statusText}
							</p>
						) : null}
						<h2 className={onChangePreferences ? "sr-only" : "px-[var(--spacing-2)] text-body font-medium"}>
							{t("messages.recentActivity")}
						</h2>
						<ActivityList
							pending={owner ? (status.data?.pending ?? []).filter((row) => Date.parse(row.at) >= threshold) : []}
							items={owner ? scopedItems : []}
							loadOlder={status.loadOlder}
							loadingOlder={status.loadingOlder}
							olderError={status.olderError}
							openVisit={(id) => visit(`/ai/visits/${encodeURIComponent(id)}`)}
							messages={messages}
							entries={[...(status.data?.activity ?? []), ...older.flatMap((page) => page.activity)]}
							currentConversationId={conversation?.id}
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
							openItem={openItem}
							openChanges={(row) =>
								openPanel({
									key: `memory-change:${row.id}`,
									title: t("chat.memoryUpdated"),
									content: <MemoryChangesPane changes={row.memoryChanges ?? []} />,
								})
							}
							openMessage={jump}
							openSchedule={openSchedule}
						/>
					</>
				)}
			</div>
		</div>
	);
}

function BotPreferences({
	botId,
	onAsk,
	onSettings,
}: {
	botId: string;
	onAsk: () => void;
	onSettings: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	const soul = useBotSoul(botId);
	return (
		<>
			<section className="px-[var(--spacing-2)]">
				<h2 className="text-caption text-[var(--color-text-secondary)]">{t("botStatus.behavior")}</h2>
				{soul.isError ? (
					<Button variant="link" onClick={() => void soul.refetch()}>
						{t("app.retry")}
					</Button>
				) : (
					<p className="pt-[var(--spacing-2)] text-body whitespace-pre-wrap wrap-anywhere">
						{soul.isPending ? t("app.loading") : soul.data.content?.trim() || t("botStatus.defaultBehavior")}
					</p>
				)}
			</section>
			{onSettings && (
				<ListGroup appearance="plain">
					<ListRow title={t("messages.botProfile")} chevron onClick={onSettings} />
				</ListGroup>
			)}
			<Button pill block className="mt-auto" onClick={onAsk}>
				<MessageCircle size={ICON_SIZE.md} aria-hidden />
				{t("botStatus.editByChat")}
			</Button>
		</>
	);
}
