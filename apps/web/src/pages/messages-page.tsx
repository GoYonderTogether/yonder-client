import {
	activeAgentSubtasks,
	agentChatStatus,
	findPendingBotReply,
	isTwoPartyAgentChat,
	messageToMarkRead,
	ownedBotFor,
} from "@yonder/chat-model";
import type { Conversation, Member } from "@yonder/protocol";
import { Button, EmptyState, IconButton, Spinner } from "@yonder/ui-components";
import {
	type CachedMessage,
	chatCacheGeneration,
	useActiveBotSubtasks,
	useBot,
	useConversations,
	useMarkConversationRead,
	useMessages,
	usePerson,
	useQuota,
	useReviewQueuedAttachment,
	useRunActions,
	useSendMessage,
	useStopReply,
} from "@yonder/ui-data";
import { BOT_VISITS_PATH, PageFrame, tabPath, useShellChrome } from "@yonder/ui-shell";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronsDown, CornerUpLeft } from "lucide-react";
import { type ReactNode, useCallback, useContext, useEffect, useEffectEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { useIncomingMessageHaptic } from "../app/message-notifications.tsx";
import { exhaustedPools, QuotaLowBanner, useChatBalanceHint, useChatQuotaNavigation } from "../features/me/index.ts";
import { PendingRecordingsContext, withPendingRecordings } from "../features/meetings/pending-recordings.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { isForeground, useForeground } from "../lib/foreground.ts";
import { notificationSendCallback } from "../lib/notification-permission.ts";
import { AttachmentDecision, type AttachmentRequest, failedAttachment } from "./attachment-decision.tsx";
import { BotWaitingBubble } from "./bot-waiting-bubble.tsx";
import {
	ConversationAgentHeader,
	type ConversationBotSettings,
	ConversationSettingsButton,
} from "./conversation-agent-header.tsx";
import { isOwnedBotChat } from "./conversation-message-menu-rows.tsx";
import {
	ConversationAvatar,
	conversationPeer,
	conversationTitle,
	primaryConversation,
} from "./conversation-presentation.tsx";
import { ConversationTitle } from "./conversation-title.tsx";
import { FocusedMessages, useFocusBack } from "./focused-messages.tsx";
import type { FocusedChat } from "./item-focus.ts";
import { useLowQuota } from "./low-quota.ts";
import { InteractiveConversationMessages } from "./message-action-dialogs.tsx";
import { SelectionSearch, useMessageSelection } from "./message-selection.tsx";
import { quotaTurns } from "./quota-turns.ts";
import { useMessageQuoteJump } from "./use-message-quote-jump.ts";
import { useMessageScroll } from "./use-message-scroll.ts";
import { VisitBar } from "./visit-bar.tsx";

const jumpButtonClass =
	"pointer-events-auto min-w-[var(--control-sm)] rounded-[var(--radius-full)]! bg-[var(--color-bg-raised)]! px-[var(--spacing-2)]! [box-shadow:var(--shadow-app-icon)]";
const newMessagesClass = `${jumpButtonClass} whitespace-nowrap tabular-nums text-[color:var(--color-accent-text)]!`;

export function ConversationPage({
	conversationId,
	disconnected,
	mainBotHome = false,
	focus,
	readActive = true,
	contacts,
	onOpenMeeting,
	onOpenMember,
	botSettings,
	onOpenGroup,
	onMention,
	header,
	leading,
	item,
}: {
	conversationId: string | null;
	disconnected: boolean;
	mainBotHome?: boolean;
	focus?: FocusedChat | undefined;
	readActive?: boolean;
	contacts?: readonly Member[] | undefined;
	onOpenMeeting?: (id: string) => void;
	onOpenMember?: (memberId: string) => void;
	botSettings?: ConversationBotSettings | undefined;
	onOpenGroup?: () => void;
	onMention?: ((memberId: string, displayName: string) => void) | undefined;
	/**
	 * What 「人」 adds around a Bot chat: `title` keeps the person's name in the top bar with the Bot
	 * named in `caption`, `trailing` goes before the settings button.
	 */
	header?: { title?: string | undefined; caption?: string | undefined; trailing?: ReactNode };
	/** Beside the top bar's leading control. */
	leading?: ReactNode;
	item?: {
		conversation: Conversation;
		heading: ReactNode;
		empty?: ReactNode;
		intro: ReactNode;
		waiting?: { activity?: string | undefined } | undefined;
	};
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const location = useLocation();
	const { mode, desktop, readingChat, left: shellLeft } = useShellChrome();
	const openItem = onOpenMeeting ?? (item ? (id: string) => navigate(`/tasks/${encodeURIComponent(id)}`) : undefined);
	const person = usePerson();
	const bot = useBot();
	const conversations = useConversations();
	const conversation = item?.conversation ?? conversations.data?.items.find((item) => item.id === conversationId);
	// The phone keeps the outgoing detail mounted behind its list. Returning from a sheet
	// or a profile, in contrast, continues the same reading session.
	const { pathname } = location;
	const onList =
		(header && (pathname === tabPath("people") || pathname === "/people/contacts")) ||
		(item && pathname === tabPath("tasks")) ||
		(conversation?.visit && pathname === BOT_VISITS_PATH);
	const openId = onList ? null : conversationId;
	const reading = readActive && !onList && !focus;
	const peer = conversation?.kind === "direct" ? conversationPeer(conversation, person?.id) : undefined;
	const agent = peer?.kind === "bot" ? peer : undefined;
	const ownedAgent = agent && ownedBotFor(agent.memberId, person?.id, bot, contacts);
	const mainBotHeader = mainBotHome && (!conversation || Boolean(agent));
	// A chat titled with its owner keeps the regular top bar.
	const taskChat = Boolean(item || focus);
	const floatingHeader = !taskChat && (mainBotHeader || Boolean(agent && !header?.title));
	const leaveFocus = useFocusBack(Boolean(focus));
	const activeTasks = useActiveBotSubtasks(
		item || conversation?.visit?.role === "visitor" ? undefined : agent?.memberId,
	);
	const subtasks =
		activeTasks.isSuccess && !activeTasks.isPlaceholderData && !activeTasks.isPaused ? activeTasks.data : undefined;
	const quota = useQuota();
	// On a warm launch, even a cached zero may predate new messages. Refresh both in parallel.
	const checkingUnread = !item && conversations.isFetching && conversations.isStale;
	const messages = useMessages(conversationId, Boolean(item || conversation?.unreadCount || checkingUnread));
	const { fetchNextPage } = messages;
	const loadEarlier = useCallback(() => void fetchNextPage({ cancelRefetch: false }), [fetchNextPage]);
	const actions = useRunActions();
	const stopReply = useStopReply();
	const notify = useAppNotice();
	const send = useSendMessage(conversationId, person?.id);
	const chooseOption =
		send.isPending || !person
			? undefined
			: (body: string, id: string) => send.mutate({ type: "text", body, clientNonce: `option:${id}` });
	const reviewQueued = useReviewQueuedAttachment(conversationId, person?.id);
	const [review, setReview] = useState<AttachmentRequest>();
	const { recordings: pendingRecordings, confirm: confirmRecording } = useContext(PendingRecordingsContext);
	const serverItems = useMemo(
		() =>
			messages.data?.pages
				.flatMap((page) => page.items)
				.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
		[messages.data],
	);
	useEffect(() => {
		const knownPending = pendingRecordings.filter(
			(recording) => !recording.chatConfirmed && recording.conversationId === conversationId,
		);
		if (!knownPending.length || !serverItems) return;
		const present = new Set(serverItems.flatMap((message) => (message.meeting ? [message.meeting.id] : [])));
		confirmRecording(
			"chatConfirmed",
			knownPending.flatMap(({ meetingId }) => (meetingId && present.has(meetingId) ? [meetingId] : [])),
		);
	}, [pendingRecordings, conversationId, serverItems, confirmRecording]);
	const items = useMemo(
		() => withPendingRecordings(serverItems, pendingRecordings, conversationId, person?.id),
		[serverItems, pendingRecordings, conversationId, person?.id],
	);
	const selection = useMessageSelection(conversationId, items ?? [], Boolean(conversation && reading && items?.length));
	const replenishedAt = quota.data?.replenishedAt ?? quota.data?.cycle.start;
	const turns = useMemo(() => quotaTurns(items ?? [], person?.id, replenishedAt), [items, person?.id, replenishedAt]);
	const linkedItems = Boolean(openItem);
	const support = useMemo(
		() => ({ agentCards: true, recordingNotes: linkedItems, taskSessions: linkedItems }),
		[linkedItems],
	);
	const {
		bottom,
		showLatest,
		newCount,
		firstNewId,
		canFitNewMessages,
		isJumping,
		atBottom,
		atLatest,
		viewUncovered,
		scrollToMessage,
		jumpToLatest,
	} = useMessageScroll(
		openId,
		items,
		readActive && messages.hasNextPage && !messages.isFetching && !messages.isFetchNextPageError
			? loadEarlier
			: undefined,
		person?.id,
		// A report starts at the top until there are chat messages to follow.
		false,
		undefined,
		selection.active,
		support,
	);
	const {
		jumpBar,
		jump: jumpToQuote,
		unreadAbove,
		jumpToUnread,
		backToQuote,
		fromEnd,
		goBack,
		reset: clearJump,
	} = useMessageQuoteJump(
		openId,
		bottom,
		atBottom,
		messages,
		{
			count: reading && !checkingUnread ? conversation?.unreadCount : undefined,
			personId: person?.id,
			support,
		},
		scrollToMessage,
	);
	const routeState = location.state as {
		statusMessageId?: string;
		keyboard?: boolean;
		excerpt?: string;
		notification?: { conversationId: string; recipientMemberId: string; messageId: string };
	} | null;
	const target = routeState?.notification;
	const notificationTarget =
		target &&
		target.recipientMemberId === person?.id &&
		target.conversationId === conversation?.id &&
		conversationId === target.conversationId
			? target
			: undefined;
	const jumpToNotification = useEffectEvent((id: string) => {
		// A resumed screen may have a warm but stale cache and no new mount.
		if (!serverItems?.some((message) => message.id === id)) void messages.refetch({ cancelRefetch: false });
		jumpToQuote(id);
	});
	useEffect(() => {
		if (notificationTarget) jumpToNotification(notificationTarget.messageId);
	}, [notificationTarget]);
	const statusMessageId = routeState?.statusMessageId;
	const jumpFromStatus = useEffectEvent(jumpToQuote);
	useEffect(() => {
		if (statusMessageId && conversationId)
			jumpFromStatus(statusMessageId, routeState?.keyboard, undefined, routeState?.excerpt);
	}, [conversationId, statusMessageId, routeState?.keyboard, routeState?.excerpt]);
	useEffect(() => {
		const jump = (event: Event) => {
			const detail = (
				event as CustomEvent<{ conversationId: string; messageId: string; keyboard?: boolean; source?: HTMLElement }>
			).detail;
			if (detail.conversationId === conversationId) jumpFromStatus(detail.messageId, detail.keyboard, detail.source);
		};
		window.addEventListener("yonder:message-jump", jump);
		return () => window.removeEventListener("yonder:message-jump", jump);
	}, [conversationId]);
	const foreground = useForeground();
	const hasQuotaCard =
		turns.expanded !== undefined ||
		(replenishedAt &&
			conversation &&
			isOwnedBotChat(conversation, person, bot, contacts) &&
			[...turns.notices.values()].some(
				(n) => n && !n.reserved && Date.parse(n.createdAt) >= Date.parse(replenishedAt),
			));
	const active = reading && !disconnected;
	// The task drawer has no leading control, and a chat opened from the timeline has Back.
	const hasSettings = mainBotHeader && mode === "mobile" && !desktop && shellLeft && !location.state?.fromTimeline;
	const settingsHint = useChatBalanceHint(
		hasSettings &&
			active &&
			foreground &&
			!selection.active &&
			conversationId === primaryConversation(conversations.data?.items, bot?.id)?.id
			? person?.id
			: undefined,
		quota.isSuccess && (quota.isFetchedAfterMount || !quota.isStale) ? quota.data : undefined,
	);
	const lowQuota = useLowQuota(
		!item && conversation && isOwnedBotChat(conversation, person, bot, contacts) ? person?.id : undefined,
		quota.data,
		serverItems,
		active && foreground && !messages.isFetching && !quota.isFetching,
	);
	const canRead = useCallback(() => isForeground() && viewUncovered(), [viewUncovered]);
	useIncomingMessageHaptic(person?.id, active ? conversation : undefined, serverItems, canRead);
	useMarkConversationRead(
		person?.id,
		conversationId,
		messageToMarkRead({
			active: active && atLatest && !selection.active,
			foreground,
			// A fetch in flight may not have the newest messages yet; marking now could read unseen ones.
			loaded: messages.isFetchedAfterMount && !messages.isFetching && !checkingUnread,
			unread: Boolean(item || conversation?.unreadCount),
			personId: person?.id,
			items,
			support,
		}),
		canRead,
		Boolean(item),
	);
	// The 「我」 sections are a detail layer over the tab: leaving them returns to this chat, so the
	// tab's location travels with the push, as the frame does for its own 「我」 entries.
	const openSection = useChatQuotaNavigation();
	if (!conversationId || !conversation)
		return (
			<PageFrame title={null} floatingHeader={floatingHeader} conversationHeader>
				{null}
			</PageFrame>
		);
	const title =
		conversation.kind === "system"
			? t("friendRequests.notifications")
			: peer?.displayName || conversationTitle(conversation, person?.id);
	const waitingReply =
		person &&
		agent &&
		!conversation.visit &&
		isTwoPartyAgentChat(conversation, person.id) &&
		(item || ownedAgent) &&
		findPendingBotReply(items, agent.memberId, person.id);
	const live = !disconnected && !conversation.closedReason && !messages.isError && !messages.isPlaceholderData;
	const waitingTask = live && item?.conversation.id === conversationId ? item.waiting : undefined;
	const showReplyDots = Boolean(waitingReply || waitingTask);
	const stopFor = (message: CachedMessage) => {
		const run = message.run;
		if (
			!person ||
			disconnected ||
			conversation.closedReason ||
			stopReply.isPending ||
			run?.messageId !== message.id ||
			(run.status !== "queued" && run.status !== "running")
		)
			return undefined;
		const ownsInput = items?.some((input) => input.id === run.userMessageId && input.senderId === person.id);
		const observesOwnBot = conversation.visit?.role === "host" && ownedAgent?.id === message.senderId;
		if (!ownsInput && !observesOwnBot) return undefined;
		return () =>
			stopReply.mutate(
				{
					conversationId,
					messageId: conversation.kind === "group" ? run.userMessageId : message.id,
				},
				{ onError: () => notify({ key: "stop-reply", text: t("botStatus.stopFailed"), tone: "error" }) },
			);
	};
	const replyWithStatus = (status: "running" | "queued") =>
		items?.find(
			(message) => message.senderId === agent?.memberId && message.run?.status === status && stopFor(message),
		);
	const activeReply = replyWithStatus("running") ?? replyWithStatus("queued");
	const stopActiveReply = activeReply && stopFor(activeReply);
	const tasks = agent && !focus && !disconnected ? activeAgentSubtasks(agent.memberId, subtasks) : [];
	const status = agent && !disconnected ? agentChatStatus(items, agent.memberId, undefined) : undefined;
	const statusText =
		status?.kind === "processing" ? status.step : status?.kind === "typing" ? t("chat.agentStatus.typing") : undefined;
	const openPeer = peer && onOpenMember ? () => onOpenMember(peer.memberId) : undefined;

	const openIdentity = conversation.kind === "group" ? onOpenGroup : openPeer;

	const headerControls = Boolean(agent && !taskChat);
	const agentHeader = agent ? (
		<ConversationAgentHeader
			agent={agent}
			conversation={conversation}
			ownedAgent={ownedAgent}
			title={title}
			statusText={item || focus ? undefined : statusText}
			activity={{
				status: status?.kind ?? (tasks.length ? "processing" : undefined),
				run: activeReply?.run ?? undefined,
				items,
				visible: readActive && foreground && !disconnected,
			}}
			tasks={tasks}
			onOpenTask={openItem}
			working={!focus && showReplyDots && !disconnected}
			reply={
				headerControls && activeReply && stopActiveReply ? { id: activeReply.id, stop: stopActiveReply } : undefined
			}
			onOpen={taskChat ? undefined : openIdentity}
			status={taskChat ? undefined : botSettings}
			inline={Boolean(taskChat || header?.title)}
			avatarOnly={Boolean(header?.title)}
		/>
	) : null;

	const afterTopBar = item ? item.heading : focus || header?.title ? null : agentHeader;
	const intro =
		!messages.isLoading && !messages.isError && items?.length === 0 && item?.empty ? (
			<>
				{item.intro}
				{item.empty}
			</>
		) : (
			item?.intro
		);

	const history = {
		conversation,
		messages: serverItems ?? [],
		onJump: jumpToQuote,
		pageCount: messages.data?.pages.length ?? 0,
		loadEarlier: messages.hasNextPage ? loadEarlier : undefined,
		loading: messages.isFetching,
		failed: messages.isFetchNextPageError,
	};
	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<PageFrame
				floatingHeader={floatingHeader && !selection.active}
				settingsHint={settingsHint}
				contextualHeader={
					selection.active
						? {
								leading: (
									<Button variant="ghost" onClick={selection.clear}>
										{t("app.cancel")}
									</Button>
								),
								title: (
									<span role="status" className="truncate">
										{t("chat.messagesSelected", { count: selection.messages.length })}
									</span>
								),
								action: <SelectionSearch {...history} />,
							}
						: focus
							? {
									leading: (
										<IconButton aria-label={t("app.back")} onClick={leaveFocus}>
											<ChevronLeft aria-hidden />
										</IconButton>
									),
									title: agentHeader,
									titleAlign: "start",
								}
							: undefined
				}
				conversationHeader
				leading={
					!shellLeft && mainBotHome && location.state?.fromTimeline ? (
						<IconButton aria-label={t("app.back")} onClick={() => navigate(-1)}>
							<ChevronLeft aria-hidden />
						</IconButton>
					) : (
						leading
					)
				}
				title={
					item ? (
						agentHeader
					) : agent ? (
						header?.title ? (
							<div className="flex min-w-0 items-center gap-[var(--spacing-2)]">
								{agentHeader}
								<ConversationTitle title={header.title} caption={header.caption ?? ""} />
							</div>
						) : null
					) : openIdentity ? (
						<button
							type="button"
							data-chat-identity
							className="block max-w-full cursor-pointer truncate rounded-[var(--radius-control-sm)] text-start"
							onClick={openIdentity}
							aria-label={title}
							title={header?.caption}
						>
							{header?.caption ? <ConversationTitle title={title} caption={header.caption} /> : title}
						</button>
					) : (
						title
					)
				}
				titleAlign={agent && !item && !header?.title && !leading ? "center" : "start"}
				afterTopBar={
					selection.active ? null : unreadAbove && !newCount && !isJumping && reading ? (
						<>
							{afterTopBar}
							<div className={floatingHeader ? "absolute inset-x-0 top-full" : "relative z-10"}>
								<div className="absolute end-[var(--spacing-4)] top-[var(--spacing-2)]">
									<Button
										data-chat-jump-unread
										size="sm"
										className={newMessagesClass}
										onClick={(event) => jumpToUnread(event.detail === 0)}
									>
										<ArrowUp size={16} aria-hidden />
										{t("chat.newMessages", { count: unreadAbove })}
									</Button>
								</div>
							</div>
						</>
					) : (
						afterTopBar
					)
				}
				scrollOverlay={
					focus ? (
						<FocusedMessages
							key={focus.id}
							focus={focus}
							optionHistory={items ?? []}
							onChooseOption={live ? chooseOption : undefined}
							conversation={conversation}
							person={person}
							bot={bot}
							contacts={contacts}
							disconnected={disconnected}
						/>
					) : null
				}
				action={
					!taskChat && (openIdentity || header?.trailing) ? (
						<div className="flex items-center gap-[var(--spacing-2)]">
							{header?.trailing}
							{openIdentity ? (
								<ConversationSettingsButton onOpen={openIdentity} {...history} bot={Boolean(agent)} />
							) : null}
						</div>
					) : undefined
				}
				width="full"
			>
				<VisitBar conversation={conversation} />
				{conversation.visit?.role === "visitor" &&
				conversation.visit.state === "self_pay" &&
				quota.data &&
				exhaustedPools(quota.data).length > 0 ? (
					// A visitor paying from their own balance is told that balance is what ran out.
					<p
						role="status"
						className="rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]"
					>
						{t("visits.selfPayQuota")}
					</p>
				) : quota.data &&
					conversation.kind !== "system" &&
					!(quota.data.resetCards && quota.data.pools.main.daily && hasQuotaCard) ? (
					<QuotaLowBanner
						quota={quota.data}
						onOpenInvite={() => openSection("/me/invite")}
						onOpenUsage={() => openSection("/me/quota")}
					/>
				) : null}
				{messages.isLoading ? <p role="status">{t("chat.loadingHistory")}</p> : null}
				{messages.isError && !messages.isFetchNextPageError ? (
					<Button variant="link" onClick={() => void messages.refetch()}>
						{t("app.retry")}
					</Button>
				) : null}
				{!intro && !showReplyDots && !messages.isLoading && !messages.isError && items?.length === 0 ? (
					<div className="flex flex-1 items-center justify-center">
						<EmptyState
							className={mainBotHome ? "animate-none!" : ""}
							icon={item || agent ? null : <ConversationAvatar conversation={conversation} personId={person?.id} />}
							title={t("chat.emptyTitle")}
						/>
					</div>
				) : null}
				{intro || items?.length || showReplyDots ? (
					<div
						className={`mx-auto flex w-full ${readingChat ? "max-w-[var(--width-reading)]" : desktop && mode === "wide" ? "max-w-[840px]" : "max-w-[680px]"} flex-col gap-[var(--spacing-4)]`}
						role="log"
						data-main-bot-home={mainBotHome || undefined}
						aria-label={t("nav.messages")}
					>
						{!messages.hasNextPage ? intro : null}
						{messages.hasNextPage ? (
							<div className="flex min-h-[var(--icon-sm)] justify-center text-[var(--color-text-secondary)]">
								{messages.isFetchingNextPage ? (
									<Spinner size="sm" label={t("chat.loadingEarlier")} />
								) : messages.isFetchNextPageError ? (
									<Button size="sm" variant="link" onClick={loadEarlier}>
										{t("chat.retryEarlier")}
									</Button>
								) : null}
							</div>
						) : null}
						{items?.length ? (
							<InteractiveConversationMessages
								key={conversation.id}
								mainBotHome={mainBotHome}
								turns={turns}
								lowQuota={lowQuota?.conversationId === conversation.id ? lowQuota : undefined}
								onOpenQuota={() => openSection("/me/quota")}
								items={items}
								selection={selection}
								hasFullHistory={!messages.hasNextPage}
								conversation={conversation}
								person={person}
								bot={bot}
								contacts={contacts}
								disconnected={disconnected}
								retrying={actions.retry.isPending}
								onOpenRelated={(id) => navigate(`/messages/${encodeURIComponent(id)}`)}
								onOpenMember={onOpenMember}
								onMention={onMention}
								onJumpToQuote={jumpToQuote}
								onStopModelFor={stopFor}
								{...(!headerControls ? { onStopFor: stopFor } : {})}
								{...(openItem ? { onOpenMeeting: openItem } : {})}
								attachmentActions={{
									reviewQueued,
									remove: (message, discard) => setReview({ message, discard, generation: discard.generation }),
								}}
								onResend={async (message) => {
									const nonce = message.clientNonce;
									if (
										!nonce?.trim() ||
										!person ||
										message.senderId !== person.id ||
										message.conversationId !== conversationId ||
										!message.sendFailed
									)
										return;
									const option = nonce.startsWith("option:");
									if (option && (disconnected || send.isPending)) return;
									const onDelivered = notificationSendCallback(person?.id);
									const generation = chatCacheGeneration();
									if (failedAttachment(message, person.id, conversationId ?? undefined)) {
										setReview({ message, generation });
										return;
									}
									if (!option) {
										try {
											if (await send.retryQueued(nonce, onDelivered)) return;
										} catch {
											notify({ key: "attachment-queue", text: t("chat.cacheFailed"), tone: "error" });
											return;
										}
									}
									if (message.queuedLocally || generation !== chatCacheGeneration()) return;
									send.mutate(
										{
											type: message.sendType ?? "text",
											body: message.body ?? "",
											clientNonce: nonce,
											attachmentIds: message.attachments.map((attachment) => attachment.id),
											attachments: message.attachments,
											...(message.replyToId ? { replyToId: message.replyToId } : {}),
											...(message.replyTo ? { replyTo: message.replyTo } : {}),
											...(message.voice ? { voice: message.voice } : {}),
											...(message.mentionedMemberIds ? { mentionedMemberIds: message.mentionedMemberIds } : {}),
										},
										onDelivered
											? {
													onSuccess: () => {
														if (generation === chatCacheGeneration()) void onDelivered();
													},
												}
											: undefined,
									);
								}}
								onRetry={(id) => {
									const run = turns.latest.get(id)?.run;
									if (run?.failureReason === "model_unavailable" && run.status === "failed") {
										actions.retry.mutate(
											{ messageId: id, runId: run.id },
											{
												onError: () =>
													notify({ key: "model-retry", text: t("models.policy.retryFailed"), tone: "error" }),
											},
										);
									} else actions.retry.mutate(id);
								}}
								onChooseOption={chooseOption}
							/>
						) : null}
						{showReplyDots &&
						!(
							waitingReply &&
							waitingReply.run?.failureReason === "waiting_model" &&
							waitingReply.run.status === "queued" &&
							ownedAgent
						) ? (
							<BotWaitingBubble
								key={waitingReply ? waitingReply.run?.id : conversationId}
								run={
									live && waitingReply && waitingReply.run?.conversationId === conversationId
										? waitingReply.run
										: undefined
								}
								activity={waitingTask?.activity}
								onStop={waitingReply && !headerControls ? stopFor(waitingReply) : undefined}
							/>
						) : null}
						<div ref={bottom} className="h-px shrink-0" />
					</div>
				) : null}
			</PageFrame>
			{review &&
			review.generation === chatCacheGeneration() &&
			failedAttachment(review.message, person?.id, conversationId ?? undefined) &&
			serverItems?.includes(review.message) ? (
				<AttachmentDecision
					key={review.message.id}
					request={review}
					send={send}
					close={() => setReview(undefined)}
					onDelivered={notificationSendCallback(person?.id)}
				/>
			) : null}
			{reading && !selection.active ? (
				<div
					ref={jumpBar}
					data-quote-return={backToQuote && !atBottom ? true : undefined}
					className={`absolute inset-x-0 min-h-[var(--control-sm)] bottom-[calc(var(--native-dock-height,0px)_+_var(--floating-status-height,0px)_+_var(--spacing-4))] flex gap-[var(--spacing-2)] pointer-events-none ${newCount ? "flex-wrap justify-end px-[var(--spacing-4)]" : "justify-center"}`}
				>
					{goBack && !atBottom && (
						<Button
							data-chat-jump-back
							variant="secondary"
							size="sm"
							onClick={(event) => goBack(event.detail === 0)}
							className={backToQuote ? "pointer-events-auto" : jumpButtonClass}
						>
							{backToQuote ? <ChevronsDown size={16} aria-hidden /> : <CornerUpLeft size={16} aria-hidden />}
							{backToQuote ? t("chat.backToQuote") : t("app.back")}
						</Button>
					)}
					{showLatest && (!fromEnd || newCount > 0) && (
						<Button
							data-chat-jump-latest
							aria-label={newCount > 0 ? t("chat.newMessages", { count: newCount }) : t("chat.jumpToLatest")}
							variant="secondary"
							size="sm"
							onClick={(event) => {
								if (newCount > 1 && firstNewId && !canFitNewMessages())
									return jumpToUnread(event.detail === 0, firstNewId);
								clearJump();
								jumpToLatest();
							}}
							className={newCount ? newMessagesClass : jumpButtonClass}
						>
							<ArrowDown size={16} aria-hidden />
							{newCount > 0 && t("chat.newMessages", { count: newCount })}
						</Button>
					)}
				</div>
			) : null}
		</div>
	);
}
