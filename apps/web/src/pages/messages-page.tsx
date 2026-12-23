import {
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
import { PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ArrowDown, ChevronLeft } from "lucide-react";
import { type ReactNode, useCallback, useContext, useEffect, useEffectEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { exhaustedPools, QuotaLowBanner } from "../features/me/index.ts";
import { PendingRecordingsContext, withPendingRecordings } from "../features/meetings/pending-recordings.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { isForeground, useForeground } from "../lib/foreground.ts";
import { notificationSendCallback } from "../lib/notification-permission.ts";
import { AttachmentDecision, type AttachmentRequest, failedAttachment } from "./attachment-decision.tsx";
import { BotWaitingBubble } from "./bot-waiting-bubble.tsx";
import {
	ConversationAgentHeader,
	ConversationAgentStatus,
	type ConversationBotSettings,
	ConversationSettingsButton,
} from "./conversation-agent-header.tsx";
import { ConversationAvatar, conversationPeer, conversationTitle } from "./conversation-presentation.tsx";
import { ConversationTitle } from "./conversation-title.tsx";
import { InteractiveConversationMessages } from "./message-action-dialogs.tsx";
import { useMessageQuoteJump } from "./use-message-quote-jump.ts";
import { useMessageScroll } from "./use-message-scroll.ts";
import { VisitBar } from "./visit-bar.tsx";

export function ConversationPage({
	conversationId,
	disconnected,
	mainBotHome = false,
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
		title: ReactNode;
		action: ReactNode;
		intro: ReactNode;
		waiting?: { activity?: string | undefined } | undefined;
	};
}) {
	const { t } = useTranslation();
	const [selectionSlot, setSelectionSlot] = useState<HTMLDivElement | null>(null);
	const navigate = useNavigate();
	const location = useLocation();
	const { mode, desktop, readingChat, left: shellLeft } = useShellChrome();
	const openItem = onOpenMeeting ?? (item ? (id: string) => navigate(`/tasks/${encodeURIComponent(id)}`) : undefined);
	const person = usePerson();
	const bot = useBot();
	const conversations = useConversations();
	const conversation = item?.conversation ?? conversations.data?.items.find((item) => item.id === conversationId);
	const peer = conversation?.kind === "direct" ? conversationPeer(conversation, person?.id) : undefined;
	const agent = peer?.kind === "bot" ? peer : undefined;
	const ownedAgent = agent && ownedBotFor(agent.memberId, person?.id, bot, contacts);
	const mainBotHeader = mainBotHome && (!conversation || Boolean(agent));
	// A Bot chat titled with its owner keeps a regular top bar; its intro block scrolls with the chat.
	const floatingHeader = mainBotHeader || Boolean(agent && !item && !header?.title);
	const showAgentIdentity = Boolean(agent && (!item || mode !== "mobile"));
	const activeTasks = useActiveBotSubtasks(
		item || conversation?.visit?.role === "visitor" ? undefined : agent?.memberId,
	);
	const subtasks =
		activeTasks.isSuccess && !activeTasks.isPlaceholderData && !activeTasks.isPaused ? activeTasks.data : undefined;
	const quota = useQuota();
	// The frame can prefetch history before this view opens. Verify the latest history when opening an unread chat.
	const messages = useMessages(conversationId, Boolean(item || conversation?.unreadCount));
	const { fetchNextPage } = messages;
	const loadEarlier = useCallback(() => void fetchNextPage({ cancelRefetch: false }), [fetchNextPage]);
	const actions = useRunActions();
	const stopReply = useStopReply();
	const notify = useAppNotice();
	const send = useSendMessage(conversationId, person?.id);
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
	const { bottom, showLatest, newCount, atBottom, viewUncovered, jumpToLatest } = useMessageScroll(
		conversationId,
		items,
		readActive && messages.hasNextPage && !messages.isFetching && !messages.isFetchNextPageError
			? loadEarlier
			: undefined,
		person?.id,
	);
	const jumpToQuote = useMessageQuoteJump(bottom, messages);
	const statusMessageId = (location.state as { statusMessageId?: string } | null)?.statusMessageId;
	const jumpFromStatus = useEffectEvent((id: string) => jumpToQuote(id));
	useEffect(() => {
		if (statusMessageId && conversationId) jumpFromStatus(statusMessageId);
	}, [conversationId, statusMessageId]);
	useEffect(() => {
		const jump = (event: Event) => {
			const detail = (event as CustomEvent<{ conversationId: string; messageId: string }>).detail;
			if (detail.conversationId === conversationId) jumpFromStatus(detail.messageId);
		};
		window.addEventListener("yonder:message-jump", jump);
		return () => window.removeEventListener("yonder:message-jump", jump);
	}, [conversationId]);
	const foreground = useForeground();
	const canRead = useCallback(() => isForeground() && viewUncovered(), [viewUncovered]);
	useMarkConversationRead(
		person?.id,
		conversationId,
		messageToMarkRead({
			active: readActive && !disconnected,
			foreground,
			// A fetch in flight may not have the newest messages yet; marking now could read unseen ones.
			loaded: messages.isFetchedAfterMount && !messages.isFetching,
			unread: Boolean(item || conversation?.unreadCount),
			personId: person?.id,
			items,
			support: { agentCards: true, recordingNotes: Boolean(openItem), taskSessions: Boolean(openItem) },
		}),
		canRead,
		Boolean(item),
	);
	// The 「我」 sections are a detail layer over the tab: leaving them returns to this chat, so the
	// tab's location travels with the push, as the frame does for its own 「我」 entries.
	const openSection = (target: string) => navigate(target, { state: { tabLocation: location.pathname } });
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
	// The header lists the Bot's work across chats. A bubble belongs only to its
	// originating owner conversation, even after the parent reply has finished.
	const background =
		live && !item && person && ownedAgent && !conversation.visit && isTwoPartyAgentChat(conversation, person.id)
			? subtasks?.find(
					(task) =>
						task.source === "subtask" &&
						task.botMemberId === ownedAgent.id &&
						task.conversationId === conversationId &&
						task.state === "running" &&
						!task.endedAt &&
						!task.archived &&
						task.title.trim(),
				)
			: undefined;
	const showReplyDots = Boolean(waitingReply || waitingTask || background);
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
	const status = agent && !disconnected ? agentChatStatus(items, agent.memberId, subtasks) : undefined;
	const work = status?.kind === "processing" ? status : undefined;
	const statusText = work
		? [
				work.titles.length &&
					t("chat.agentStatus.processing", { titles: work.titles.join(t("chat.agentStatus.separator")) }),
				work.step,
			]
				.filter(Boolean)
				.join(" · ")
		: status?.kind === "typing"
			? t("chat.agentStatus.typing")
			: undefined;
	const openPeer = peer && onOpenMember ? () => onOpenMember(peer.memberId) : undefined;

	const openIdentity = conversation.kind === "group" ? onOpenGroup : openPeer;

	const agentHeader =
		agent && showAgentIdentity ? (
			<ConversationAgentHeader
				agent={agent}
				conversation={conversation}
				ownedAgent={ownedAgent}
				title={title}
				statusText={item ? undefined : statusText}
				activity={{
					status: status?.kind,
					run: activeReply?.run ?? undefined,
					items,
					visible: readActive && foreground && !disconnected,
				}}
				work={work}
				working={showReplyDots && !disconnected}
				reply={activeReply && stopActiveReply ? { id: activeReply.id, stop: stopActiveReply } : undefined}
				onOpen={item ? undefined : openIdentity}
				status={item ? undefined : botSettings}
				inline={Boolean(item)}
			/>
		) : null;

	// A Bot chat titled with its owner carries the intro block in its scroll content instead.
	const afterTopBar = item
		? agentHeader && !showReplyDots && statusText && <ConversationAgentStatus text={statusText} />
		: header?.title
			? null
			: agentHeader;

	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<PageFrame
				floatingHeader={floatingHeader}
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
						<div className="flex min-w-0 items-center gap-[var(--spacing-2)]">
							{agentHeader}
							{item.title}
						</div>
					) : agent ? (
						header?.title ? (
							<ConversationTitle title={header.title} caption={header.caption ?? ""} />
						) : null
					) : openIdentity ? (
						<button
							type="button"
							data-chat-identity
							className="block max-w-full cursor-pointer truncate rounded-[var(--radius-control-sm)] text-start focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
							onClick={openIdentity}
						>
							{title}
						</button>
					) : (
						title
					)
				}
				titleAlign={agent && !item && !header?.title && !leading ? "center" : "start"}
				afterTopBar={afterTopBar}
				action={
					item ? (
						item.action
					) : openIdentity || header?.trailing ? (
						<div className="flex items-center gap-[var(--spacing-2)]">
							{header?.trailing}
							{openIdentity ? (
								<ConversationSettingsButton
									onOpen={openIdentity}
									conversation={conversation}
									messages={serverItems ?? []}
									onJump={jumpToQuote}
									pageCount={messages.data?.pages.length ?? 0}
									loadEarlier={messages.hasNextPage ? loadEarlier : undefined}
									loading={messages.isFetching}
									failed={messages.isFetchNextPageError}
									bot={Boolean(agent)}
								/>
							) : null}
						</div>
					) : undefined
				}
				width="full"
			>
				{header?.title && !item ? agentHeader : null}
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
				) : quota.data && conversation.kind !== "system" ? (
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
				{!item?.intro && !showReplyDots && !messages.isLoading && !messages.isError && items?.length === 0 ? (
					<div className="flex flex-1 items-center justify-center">
						<EmptyState
							icon={item || agent ? null : <ConversationAvatar conversation={conversation} personId={person?.id} />}
							title={t("chat.emptyTitle")}
						/>
					</div>
				) : null}
				{item?.intro || items?.length || showReplyDots ? (
					<div
						className={`mx-auto flex w-full ${readingChat ? "max-w-[var(--width-reading)]" : desktop && mode === "wide" ? "max-w-[840px]" : "max-w-[680px]"} flex-col gap-[var(--spacing-4)] [&_[data-message-highlighted]]:outline [&_[data-message-highlighted]]:outline-offset-[var(--spacing-1)] [&_[data-message-highlighted]]:outline-[var(--color-accent)]`}
						role="log"
						aria-label={t("nav.people")}
					>
						{!messages.hasNextPage ? item?.intro : null}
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
								items={items}
								selectionSlot={selectionSlot}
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
								{...(!agentHeader ? { onStopFor: stopFor } : {})}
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
											...(message.skillIds ? { skillIds: message.skillIds } : {}),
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
								onRetry={(id) => actions.retry.mutate(id)}
								onChooseOption={
									send.isPending || !person
										? undefined
										: (body, id) => send.mutate({ type: "text", body, clientNonce: `option:${id}` })
								}
							/>
						) : null}
						{showReplyDots ? (
							<BotWaitingBubble
								key={background?.id ?? (waitingReply ? waitingReply.run?.id : conversationId)}
								run={
									!background && live && waitingReply && waitingReply.run?.conversationId === conversationId
										? waitingReply.run
										: undefined
								}
								activity={
									background
										? t("chat.agentStatus.processing", { titles: background.title.trim() })
										: waitingTask?.activity
								}
								onOpen={background && openItem ? () => openItem(background.id) : undefined}
								onStop={!background && waitingReply && !agentHeader ? stopFor(waitingReply) : undefined}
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
			<div
				ref={setSelectionSlot}
				className="mx-auto w-full max-w-[var(--width-reading)] shrink-0 px-[var(--spacing-2)] empty:hidden"
			/>
			{showLatest || (items?.length && conversation.unreadCount > 0 && !atBottom) ? (
				<div className="absolute inset-x-0 bottom-[calc(var(--native-dock-height,0px)_+_var(--floating-status-height,0px)_+_var(--spacing-4))] flex justify-center pointer-events-none">
					<Button
						data-chat-jump-latest
						aria-label={newCount > 0 ? t("chat.newMessages", { count: newCount }) : t("chat.jumpToLatest")}
						variant="secondary"
						size="sm"
						onClick={jumpToLatest}
						className="pointer-events-auto min-w-[var(--control-sm)] rounded-[var(--radius-full)]! bg-[var(--color-bg-raised)]! px-[var(--spacing-2)]! [box-shadow:var(--shadow-app-icon)]"
					>
						{newCount > 0 ? (
							<span className="tabular-nums">{newCount}</span>
						) : (
							<ArrowDown size={16} aria-hidden="true" />
						)}
					</Button>
				</div>
			) : null}
		</div>
	);
}
