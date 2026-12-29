import type { BotStatusEntry, Conversation, ConversationMember, ItemSummary, Member } from "@yonder/protocol";
import { Avatar, cn, Segmented, TaskIcon, useDragScroll } from "@yonder/ui-components";
import { useBotStatus, useItems, useMessages } from "@yonder/ui-data";
import { type SidePage, useShellChrome, useSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight, Pencil, Plus } from "lucide-react";
import { lazy, type ReactNode, Suspense, useCallback, useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { ChatPortrait } from "../../app/chat-portrait.ts";
import { useBotChoices } from "../../app/use-bot-choices.tsx";
import { BotName } from "../../features/members/bots/bot-name.tsx";
import { MemoryChangesPane } from "../memory-updated-line.tsx";
import { SchedulePanel } from "../schedule-panel.tsx";
import { UnreadBadge } from "../unread-badge.tsx";
import { ActivityDetail } from "./activity-detail.tsx";
import { activityIcon, activitySince } from "./activity-item.ts";
import { ActivityList } from "./activity-list.tsx";
import { isLocalPreview } from "./is-local-preview.ts";

const LocalLog = lazy(() => import("./local-feed.tsx").then((m) => ({ default: m.LocalLog })));

export function BotStatusPanel({
	bot,
	owner,
	defaultBot,
	compact = false,
	itemsOnly = false,
	statusText,
	conversation,
	contacts,
	onDismiss,
	onOpenActivity,
	onOpenIdentity,
	settings,
	initialPreferences = false,
}: {
	bot: ConversationMember;
	owner: boolean;
	defaultBot: Member | undefined;
	compact?: boolean;
	itemsOnly?: boolean;
	statusText?: string | undefined;
	conversation: Conversation | undefined;
	contacts: readonly Member[];
	onDismiss?: () => void;
	onOpenActivity?: (page: SidePage) => void;
	onOpenIdentity: (preferences: boolean) => void;
	settings?: ReactNode;
	initialPreferences?: boolean;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const location = useLocation();
	const { choices } = useBotChoices();
	const side = useSidePanel();
	const { mode, desktop } = useShellChrome();
	const full = compact && !desktop;
	const portrait = useContext(ChatPortrait);
	const [preferences, setPreferences] = useState(initialPreferences);
	const primary = bot.memberId === defaultBot?.id;
	const scope = conversation?.kind === "group" ? conversation.id : undefined;
	const history = useMessages(owner ? null : (conversation?.id ?? null));
	const cutoff = activitySince();
	const status = useBotStatus(bot.memberId, scope, cutoff.toISOString(), owner);
	const useFallbackItems = owner && status.isSuccess && status.data.items === undefined;
	const items = useItems(primary && !scope ? null : bot.memberId, useFallbackItems);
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
	].filter((item) => !scope || item.conversationId === scope);
	const messages = history.data?.pages.flatMap((page) => page.items) ?? [];
	// Full-screen status already has its own browser Back entry.
	const visit = (path: string, state?: { statusMessageId: string }) => void navigate(path, { replace: full, state });

	const jump = (conversationId: string, messageId: string) => {
		if (conversationId === conversation?.id) {
			window.dispatchEvent(new CustomEvent("yonder:message-jump", { detail: { conversationId, messageId } }));
			if (onDismiss) onDismiss();
			else if (mode !== "wide") side.close();
		} else visit(`/messages/${encodeURIComponent(conversationId)}`, { statusMessageId: messageId });
	};
	const openPanel = (page: SidePage) => {
		if (onOpenActivity) onOpenActivity(page);
		else side.push(page);
	};
	const sameChat = (botId: string, chatId: string) =>
		owner &&
		conversation?.kind === "direct" &&
		!conversation.visit &&
		!conversation.closedReason &&
		botId === bot.memberId &&
		chatId === conversation.id;
	const openItem = (item: ItemSummary) => {
		if (item.source !== "visit") {
			const pathname =
				item.botMemberId === bot.memberId && !scope
					? location.pathname
					: choices.find((choice) => choice.id === item.botMemberId)?.path;
			onDismiss?.();
			if (!pathname) {
				// A historical record can outlive its Bot. Never address a reply to the current Bot by mistake.
				void navigate(`/tasks/${encodeURIComponent(item.id)}`, { replace: full });
				return;
			}
			const params = new URLSearchParams(location.search);
			params.set("activity", "items");
			params.set("focus", item.id);
			if (item.executionIds && item.executionIds.length > 1) params.set("overview", item.id);
			else params.delete("overview");
			void navigate(
				{ pathname, search: params.toString(), hash: location.hash },
				{
					replace: full,
					state:
						(compact || itemsOnly) && conversation
							? {
									...location.state,
									focusOrigin: { key: location.key, conversationId: conversation.id, itemId: item.id, avatar: compact },
								}
							: location.state,
				},
			);
			return;
		}
		const useComposer = sameChat(item.botMemberId, item.conversationId);
		openPanel({
			key: `status-item:${item.id}`,
			title: item.title,
			icon: <TaskIcon title={item.title} iconId={activityIcon(item)} variant="soft" />,
			fillWorkspace: true,
			useComposer,
			content: <ActivityDetail summary={item} quote={useComposer && primary} dismissStatus={onDismiss} />,
		});
	};
	const openSchedule = (id: string, title: string, entry: BotStatusEntry) =>
		openPanel({
			key: `status-schedule:${id}`,
			icon: <TaskIcon title={title} iconId={activityIcon(entry)} variant="soft" />,
			title,
			fillWorkspace: true,
			useComposer: sameChat(entry.botId, entry.conversationId),
			content: <SchedulePanel scheduleId={id} />,
		});
	return (
		<div
			className={cn(
				"flex flex-col",
				full && "mx-auto min-h-0 w-full max-w-[var(--width-reading)] flex-1",
				compact ? "gap-[var(--spacing-3)]" : "gap-[var(--spacing-4)] px-[var(--spacing-4)] pb-[var(--spacing-4)]",
			)}
		>
			{!itemsOnly && (
				<div className="group/identity relative flex shrink-0 items-center">
					<button
						type="button"
						onClick={() => onOpenIdentity(preferences)}
						aria-label={t(settings ? "bots.basicProfile" : owner ? "bots.settings" : "members.card.title")}
						className={cn(
							"flex min-w-0 items-center gap-[var(--spacing-2)] rounded-[var(--radius-control)] p-[var(--spacing-2)] text-body hover:bg-[var(--color-bg-hover)]",
							full
								? "mx-auto max-w-[calc(100%_-_2*var(--control-lg))] shrink-0 flex-col gap-[var(--spacing-1)]!"
								: "w-full text-start",
						)}
					>
						<span
							data-reveal-target={full || undefined}
							className={cn("relative inline-flex shrink-0", full && "size-14")}
						>
							{full && portrait ? (
								<span ref={portrait.target} className="flex size-full" />
							) : (
								<Avatar
									name={bot.displayName}
									src={bot.avatarUrl}
									kind="bot"
									color={bot.avatarColor}
									size={full ? 48 : 32}
									presence={full && primary ? (statusText ? "working" : "idle") : undefined}
									className={cn(full && "size-full! rounded-full!")}
								/>
							)}
							{full && owner ? (
								<span
									aria-hidden
									data-reveal-layer="detail"
									className="glass-control absolute -bottom-[var(--spacing-1)] -end-[var(--spacing-1)] grid size-[var(--icon-lg)] place-items-center"
								>
									<Pencil size={ICON_SIZE.sm} />
								</span>
							) : null}
						</span>
						<span
							data-reveal-layer={full ? "detail" : undefined}
							className={cn("min-w-0 max-w-full truncate", full ? "text-h3 font-semibold" : "flex-1")}
						>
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
							<span className="group-has-[[data-bot-choices]]/identity:sr-only">
								{t(settings ? "bots.basicProfile" : owner ? "messages.botProfile" : "members.card.title")}
							</span>
							<ChevronRight size={ICON_SIZE.sm} aria-hidden />
						</span>
					</button>
					{settings && owner && onDismiss && !scope && compact && (
						<OtherBots current={bot.memberId} close={onDismiss} full={full} />
					)}
				</div>
			)}
			{settings && (
				<Segmented
					data-reveal-layer={full ? "body" : undefined}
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
				data-reveal-layer={full ? "body" : undefined}
				className={
					full
						? "flex min-h-0 flex-1 flex-col gap-[var(--spacing-3)] overflow-y-auto overscroll-contain pb-[calc(var(--spacing-6)+var(--safe-area-bottom,env(safe-area-inset-bottom)))] [&>*]:shrink-0"
						: "contents"
				}
			>
				{settings && preferences ? (
					settings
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
						<h2
							className={
								settings || (itemsOnly && !desktop) ? "sr-only" : "px-[var(--spacing-2)] text-body font-medium"
							}
						>
							{t(itemsOnly ? "tasks.itemHeading" : "messages.recentActivity")}
						</h2>
						<ActivityList
							viewKey={compact ? "avatar" : "items"}
							pending={
								owner && !itemsOnly ? (status.data?.pending ?? []).filter((row) => Date.parse(row.at) >= threshold) : []
							}
							items={owner ? scopedItems : []}
							loadOlder={status.loadOlder}
							loadingOlder={status.loadingOlder}
							olderError={status.olderError}
							openVisit={(id) => visit(`/ai/visits/${encodeURIComponent(id)}`)}
							messages={messages}
							entries={itemsOnly ? [] : [...(status.data?.activity ?? []), ...older.flatMap((page) => page.activity)]}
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
						{!itemsOnly && owner && primary && !scope && isLocalPreview() ? (
							<Suspense fallback={null}>
								<LocalLog />
							</Suspense>
						) : null}
					</>
				)}
			</div>
		</div>
	);
}

const choice =
	"flex w-[calc(var(--control-lg)_+_var(--spacing-1))] shrink-0 flex-col items-center justify-center gap-[var(--spacing-1)] rounded-[var(--radius-control)] py-[var(--spacing-1)] text-micro text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] motion-safe:transition-transform motion-safe:duration-[var(--duration-fast)] active:scale-90";

function OtherBots({ current, close, full }: { current: string; close: () => void; full: boolean }) {
	const { choices, open, create } = useBotChoices();
	const drag = useDragScroll<HTMLElement>("x");
	const attach = useCallback(
		(el: HTMLElement | null) => {
			if (!el) return;
			const dispose = drag(el);
			const update = () => {
				el.toggleAttribute("data-previous", el.scrollLeft > 1);
				el.toggleAttribute("data-more", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
			};
			const resize = new ResizeObserver(update);
			resize.observe(el);
			el.addEventListener("scroll", update);
			update();
			return () => {
				resize.disconnect();
				el.removeEventListener("scroll", update);
				dispose?.();
			};
		},
		[drag],
	);
	const { t } = useTranslation();
	const others = choices.filter((bot) => bot.id !== current);
	if (!others.length) return null;
	return (
		<nav
			ref={attach}
			key={others.length}
			data-bot-choices
			data-reveal-layer={full ? "detail" : undefined}
			data-no-back-gesture
			aria-label={t("bots.switchBot")}
			className={cn(
				"data-[previous]:mask-l-from-[calc(100%_-_var(--spacing-4))] data-[more]:mask-r-from-[calc(100%_-_var(--spacing-4))]",
				"flex min-w-0 select-none touch-pan-x overflow-x-auto overscroll-x-contain [scrollbar-width:none]",
				full
					? "*:w-[var(--control-lg)] absolute top-[var(--spacing-2)] start-[calc(50%_+_var(--control-lg))] -end-[var(--spacing-4)] pe-[var(--spacing-4)]"
					: "ms-[var(--spacing-2)] max-w-[40%] shrink-0",
			)}
		>
			{others.map((bot) => {
				const label = t("bots.openChat", { name: bot.remark ? `${bot.name} · ${bot.remark}` : bot.name });
				return (
					<button
						type="button"
						key={bot.id}
						title={label}
						aria-label={label}
						onClick={() => {
							close();
							open(bot.id);
						}}
						className={choice}
					>
						<span className="relative inline-flex">
							<Avatar
								kind="bot"
								size={32}
								className="rounded-full!"
								name={bot.name}
								src={bot.avatarUrl}
								color={bot.avatarColor}
							/>
							{bot.unread > 0 && (
								<span className="absolute -top-[var(--spacing-1)] -end-[var(--spacing-2)]">
									<UnreadBadge count={bot.unread} dot={bot.muted} />
								</span>
							)}
						</span>
						<span className="block max-w-full truncate px-px">{bot.name}</span>
					</button>
				);
			})}
			<button
				type="button"
				className={choice}
				aria-label={t("chatActions.createBot")}
				onClick={() => {
					close();
					create();
				}}
			>
				<span className="grid size-8 place-items-center rounded-full bg-[var(--color-bg-subtle)]">
					<Plus size={ICON_SIZE.md} aria-hidden />
				</span>
				<span className="block max-w-full truncate px-px">{t("bots.create")}</span>
			</button>
		</nav>
	);
}
