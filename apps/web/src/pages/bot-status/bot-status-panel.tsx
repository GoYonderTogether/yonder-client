import type { Conversation, ConversationMember, ItemSummary, Member } from "@yonder/protocol";
import { Avatar, Button, cn, ListGroup, Segmented } from "@yonder/ui-components";
import { useBotStatus, useItems, useMessages } from "@yonder/ui-data";
import { Overlay, type SidePage, useShellChrome, useSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Check, ChevronDown, ChevronRight, Pencil, UsersRound } from "lucide-react";
import { lazy, type ReactNode, Suspense, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { ChatPortrait } from "../../app/chat-portrait.ts";
import { useBotChoices } from "../../app/use-bot-choices.tsx";
import { BotListRow } from "../../features/members/bots/bot-list.tsx";
import { BotName } from "../../features/members/bots/bot-name.tsx";
import { usePreviewHistory } from "../../preview/use-preview-history.ts";
import { focusInChat } from "../item-focus.ts";
import { MemoryChangesPane } from "../memory-updated-line.tsx";
import { UnreadBadge } from "../unread-badge.tsx";
import { activitySince } from "./activity-item.ts";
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
	const identity = owner && (primary ? defaultBot : contacts.find((contact) => contact.id === bot.memberId));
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
	const openItem = (item: Pick<ItemSummary, "id" | "source" | "botMemberId" | "executionIds">) => {
		const state =
			(compact || itemsOnly) && conversation
				? {
						...location.state,
						focusOrigin: { key: location.key, conversationId: conversation.id, itemId: item.id, avatar: compact },
					}
				: location.state;
		onDismiss?.();
		const pathname =
			item.botMemberId === bot.memberId && !scope
				? location.pathname
				: choices.find((choice) => choice.id === item.botMemberId)?.path;
		// Dedicated sessions and historical records never inherit the currently open Bot's composer.
		if (!focusInChat(item) || !pathname) {
			void navigate(`/tasks/${encodeURIComponent(item.id)}`, {
				replace: full,
				state: { ...state, fromBotActivity: true },
			});
			return;
		}
		const params = new URLSearchParams(location.search);
		params.set("activity", "items");
		params.set("focus", item.id);
		if (item.executionIds && item.executionIds.length > 1) params.set("overview", item.id);
		else params.delete("overview");
		void navigate({ pathname, search: params.toString(), hash: location.hash }, { replace: full, state });
	};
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
							{identity ? (
								<BotName name={identity.displayName} ownedBot={identity} compact={full ? "header" : "list"} />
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
					{settings && owner && onDismiss && conversation && !scope && compact && (
						<OtherBots current={bot.memberId} conversationId={conversation.id} close={onDismiss} full={full} />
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
							pending={owner ? (status.data?.pending ?? []) : []}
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
							openSchedule={(entry) => openItem({ id: entry.id, source: "schedule_run", botMemberId: entry.botId })}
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

function OtherBots({
	current,
	conversationId,
	close,
	full,
}: {
	current: string;
	conversationId: string;
	close: () => void;
	full: boolean;
}) {
	const { choices, open, create } = useBotChoices();
	const { mode } = useShellChrome();
	const { t } = useTranslation();
	const navigate = useNavigate();
	const location = useLocation();
	const [show, setShow] = useState(false);
	const others = choices.filter((bot) => bot.id !== current);
	const unread = others.reduce((sum, bot) => sum + (bot.muted ? 0 : bot.unread), 0);
	const total = unread || others.reduce((sum, bot) => sum + bot.unread, 0);
	const label = t("bots.switchBot");
	const dismiss = () => setShow(false);
	// Pop the switcher first. The next screen can then reuse the avatar's Back entry.
	const next = useRef<(() => void) | null>(null);
	usePreviewHistory(() => {
		dismiss();
		const action = next.current;
		next.current = null;
		if (!action) return;
		close();
		action();
	}, show);
	const choose = (action: () => void) => {
		if (next.current) return;
		next.current = action;
		history.back();
	};
	const manage = () => {
		void navigate("/me/bots", {
			replace: full,
			state: {
				tabLocation: location.pathname + location.search + location.hash,
				fromBotActivity: true,
				avatarOrigin: { key: location.key, conversationId, avatar: true },
			},
		});
	};
	return (
		<>
			<button
				type="button"
				data-bot-choices
				data-reveal-layer={full ? "detail" : undefined}
				aria-haspopup="dialog"
				aria-expanded={show}
				aria-label={label}
				onClick={() => setShow(true)}
				className={cn(
					"glass-control flex shrink-0 cursor-pointer items-center px-[var(--spacing-2)] text-[var(--color-text-secondary)]",
					full ? "absolute end-0 top-[var(--spacing-3)] h-9" : "relative ms-[var(--spacing-2)] h-[var(--control-sm)]",
				)}
			>
				{others.length ? (
					<span className="flex -space-x-[var(--spacing-2)]">
						{others.slice(0, 2).map((bot) => (
							<Avatar
								key={bot.id}
								kind="bot"
								size={24}
								name={bot.displayName}
								src={bot.avatarUrl}
								color={bot.avatarColor}
							/>
						))}
					</span>
				) : (
					<UsersRound size={ICON_SIZE.md} aria-hidden />
				)}
				<ChevronDown size={ICON_SIZE.sm} className="ms-[var(--spacing-1)]" aria-hidden />
				{total > 0 && (
					<span className="absolute -top-[var(--spacing-1)] -end-[var(--spacing-1)]">
						<UnreadBadge count={total} dot={!unread} />
					</span>
				)}
			</button>
			<Overlay open={show} onClose={dismiss} mode={mode} size="alert" title={label} closeLabel={t("app.close")}>
				<div className="flex flex-col gap-[var(--spacing-3)] px-[var(--spacing-4)] pb-[var(--spacing-4)] md:pt-[var(--spacing-4)]">
					<div className="flex items-center justify-between">
						<h2 className="text-h3 font-semibold">{label}</h2>
						<Button variant="link" onClick={() => choose(manage)}>
							{t("bots.manage")}
						</Button>
					</div>
					<ListGroup>
						{choices.map((bot) => {
							const active = bot.id === current;
							const remark = bot.botRoleLabel?.trim();
							const name = remark ? `${bot.displayName} · ${remark}` : bot.displayName;
							return (
								<BotListRow
									key={bot.id}
									bot={bot}
									aria-current={active || undefined}
									aria-label={active ? name : t("bots.openChat", { name })}
									chevron={!active}
									trailing={
										active ? (
											<Check className="text-[var(--color-accent-text)]" size={ICON_SIZE.md} aria-hidden />
										) : bot.unread > 0 ? (
											<UnreadBadge count={bot.unread} dot={bot.muted} />
										) : null
									}
									onClick={active ? dismiss : () => choose(() => open(bot.id))}
								/>
							);
						})}
					</ListGroup>
					<Button block className="text-[var(--color-accent-text)]" onClick={() => choose(create)}>
						{t("chatActions.createBot")}
					</Button>
				</div>
			</Overlay>
		</>
	);
}
