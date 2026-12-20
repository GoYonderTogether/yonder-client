import {
	agentChatStatus,
	findPendingBotReply,
	isTwoPartyAgentChat,
	messageToMarkRead,
	ownedBotFor,
} from "@yonder/chat-model";
import type { Conversation, Member } from "@yonder/protocol";
import { Button, EmptyState, Spinner } from "@yonder/ui-components";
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
	useRunActions,
	useSendMessage,
	useStopReply,
} from "@yonder/ui-data";
import { PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ArrowDown } from "lucide-react";
import { type ReactNode, useCallback, useContext, useEffect, useEffectEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { useAppNotice } from "../app/app-notice.tsx";
import { PendingRecordingsContext, withPendingRecordings } from "../app/pending-recordings.ts";
import { exhaustedPools, QuotaLowBanner } from "../features/me/index.ts";
import { isForeground, useForeground } from "../lib/foreground.ts";
import { notificationSendCallback } from "../lib/notification-permission.ts";
import { BotWaitingBubble } from "./bot-waiting-bubble.tsx";
import {
	ConversationAgentHeader,
	ConversationAgentStatus,
	type ConversationBotSettings,
	ConversationSettingsButton,
} from "./conversation-agent-header.tsx";
import { ConversationMessages } from "./conversation-messages.tsx";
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
	standalone,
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
	standalone?: "chat" | "preview";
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
	};
}) {
	const { t } = useTranslation();
	const preview = standalone === "preview";
	const Transcript = preview ? ConversationMessages : InteractiveConversationMessages;
	const [selectionSlot, setSelectionSlot] = useState<HTMLDivElement | null>(null);
	const navigate = useNavigate();
	const location = useLocation();
	const { mode, desktop, readingChat } = useShellChrome();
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
	const { data: subtasks } = useActiveBotSubtasks(
		preview || item || conversation?.visit?.role === "visitor" ? undefined : agent?.memberId,
	);
	const quota = useQuota();
	// The frame can prefetch history before this view opens. Verify the latest history when opening an unread chat.
	const messages = useMessages(conversationId, Boolean(standalone || item || conversation?.unreadCount));
	const { fetchNextPage } = messages;
	const loadEarlier = useCallback(() => void fetchNextPage({ cancelRefetch: false }), [fetchNextPage]);
	const actions = useRunActions();
	const stopReply = useStopReply();
	const notify = useAppNotice();
	const send = useSendMessage(conversationId, person?.id);
	const { recordings: pendingRecordings, confirm: confirmRecording } = useContext(PendingRecordingsContext);
	const serverItems = useMemo(() => {
		const history = messages.data?.pages.flatMap((page) => page.items);
		const rows = preview
			? history?.filter((m) => m.conversationId === conversationId).flatMap(previewMessage)
			: history;
		return rows?.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
	}, [messages.data, preview, conversationId]);
	useEffect(() => {
		if (preview) return;
		const knownPending = pendingRecordings.filter(
			(recording) => !recording.chatConfirmed && recording.conversationId === conversationId,
		);
		if (!knownPending.length || !serverItems) return;
		const present = new Set(serverItems.flatMap((message) => (message.meeting ? [message.meeting.id] : [])));
		confirmRecording(
			"chatConfirmed",
			knownPending.flatMap(({ meetingId }) => (meetingId && present.has(meetingId) ? [meetingId] : [])),
		);
	}, [preview, pendingRecordings, conversationId, serverItems, confirmRecording]);
	const items = useMemo(
		() => (preview ? serverItems : withPendingRecordings(serverItems, pendingRecordings, conversationId, person?.id)),
		[preview, serverItems, pendingRecordings, conversationId, person?.id],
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
			active: !preview && readActive && !disconnected,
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
		!preview &&
		person &&
		agent &&
		!conversation.visit &&
		isTwoPartyAgentChat(conversation, person.id) &&
		(item || ownedAgent) &&
		findPendingBotReply(items, agent.memberId, person.id);
	const showReplyDots = Boolean(waitingReply);
	const stopFor = (message: CachedMessage) => {
		const run = message.run;
		if (
			preview ||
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
	const status = !preview && agent && !disconnected ? agentChatStatus(items, agent.memberId, subtasks) : undefined;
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

	const openIdentity = standalone ? undefined : conversation.kind === "group" ? onOpenGroup : openPeer;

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
				status={item || standalone ? undefined : botSettings}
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
				leading={leading}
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
					) : openIdentity || standalone || header?.trailing ? (
						<div className="flex items-center gap-[var(--spacing-2)]">
							{header?.trailing}
							{openIdentity || standalone ? (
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
				{!standalone && <VisitBar conversation={conversation} />}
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
				) : !standalone && quota.data && conversation.kind !== "system" ? (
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
				{!item?.intro && !messages.isLoading && !messages.isError && items?.length === 0 ? (
					<div className="flex flex-1 items-center justify-center">
						<EmptyState
							icon={item || agent ? null : <ConversationAvatar conversation={conversation} personId={person?.id} />}
							title={t("chat.emptyTitle")}
						/>
					</div>
				) : null}
				{item?.intro || items?.length ? (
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
							<Transcript
								inPlace={Boolean(standalone)}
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
								{...(!standalone
									? { onOpenRelated: (id: string) => navigate(`/messages/${encodeURIComponent(id)}`) }
									: {})}
								onOpenMember={onOpenMember}
								onMention={onMention}
								onJumpToQuote={jumpToQuote}
								{...(!agentHeader ? { onStopFor: stopFor } : {})}
								{...(openItem ? { onOpenMeeting: openItem } : {})}
								onResend={async (message) => {
									const nonce = message.clientNonce;
									const onDelivered = notificationSendCallback(person?.id);
									const generation = onDelivered ? chatCacheGeneration() : undefined;
									if (nonce && (await send.retryQueued(nonce, onDelivered).catch(() => true))) return;
									if (message.queuedLocally) return;
									send.mutate(
										{
											type: message.sendType ?? "text",
											body: message.body ?? "",
											clientNonce: message.clientNonce ?? "",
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
									preview || send.isPending
										? undefined
										: (body, id) => send.mutate({ type: "text", body, clientNonce: `option:${id}` })
								}
							/>
						) : null}
						{waitingReply ? <BotWaitingBubble onStop={agentHeader ? undefined : stopFor(waitingReply)} /> : null}
						<div ref={bottom} className="h-px shrink-0" />
					</div>
				) : null}
			</PageFrame>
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

// A read-only archive can contain old requests and retryable runs. Only carry
// the display fields into the normal transcript and its search results.
function previewMessage(m: CachedMessage): CachedMessage[] {
	if (
		m.type !== "text" ||
		m.outwardDraft ||
		m.recalled ||
		(!m.body?.trim() && !m.attachments.length && m.run?.status !== "failed")
	)
		return [];
	return [
		{
			id: m.id,
			conversationId: m.conversationId,
			senderId: m.senderId,
			senderKind: m.senderKind,
			type: m.type,
			body: m.body,
			attachments: m.attachments,
			createdAt: m.createdAt,
			editedAt: m.editedAt,
			version: m.version,
			replyToId: m.replyToId,
			streaming: false,
			...(m.replyTo && { replyTo: m.replyTo }),
			...(m.voice && {
				voice: {
					durationMs: m.voice.durationMs,
					...(m.voice.transcription === "completed" && { transcription: m.voice.transcription }),
				},
			}),
			...(m.channelSource && { channelSource: m.channelSource }),
			...(m.run && { run: { ...m.run, canRetry: false } }),
		},
	];
}
