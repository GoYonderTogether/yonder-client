import {
	attachmentsOutsideQuestionCard,
	displayBody,
	optionCardAttachments,
	runFailureText,
	scheduleFailureText,
	voicePresentation,
} from "@yonder/chat-model";
import { MessageBubble, SystemNotice } from "@yonder/chat-presentation";
import { Button, Spinner } from "@yonder/ui-components";
import type { CachedMessage } from "@yonder/ui-data";
import { resolveLocale } from "@yonder/ui-i18n";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SendRetry } from "../app/voice-retry.tsx";
import { QuotaPause, StorageLimitNotice } from "../features/me/index.ts";
import { ReleaseUpdateCard } from "../updates/top-notice.tsx";
import { AgentCardMessage } from "./agent-card-message.tsx";
import { ChannelBadge } from "./channel-source.tsx";
import { ConnectorIntakeMessageCard } from "./connector-intake-card.tsx";
import { ConnectorRequestCard } from "./connector-request-card.tsx";
import { ConversationMessageBody } from "./conversation-message-body.tsx";
import { ForwardedHistory } from "./forwarded-history.tsx";
import { MeetingMessageCard, RecordingLink, SharedMinutes } from "./meeting-message-card.tsx";
import { MemberCardMessage } from "./member-card-message.tsx";
import { getAttachmentDownloadItem, localMessageFiles, MessageAttachments } from "./message-attachments.tsx";
import { MessageFullscreenReader } from "./message-fullscreen-reader.tsx";
import type { MessageMenuItem, MessageMenuTarget } from "./message-menu.tsx";
import { MessageOptions } from "./message-options.tsx";
import { ignoreMessagePart } from "./message-press-target.ts";
import { MessageQuickActions, messageQuickActions } from "./message-quick-actions.tsx";
import { MessageReaction } from "./message-reaction.tsx";
import { MessageSources } from "./message-sources.tsx";
import { QuestionCard, WrittenReply } from "./question-card.tsx";
import { ReplyReferences } from "./reply-references.tsx";
import { useLongPress } from "./use-long-press.ts";
import { revealMessageRow, useMessageWindow } from "./use-message-window.ts";
import { VoiceMessage } from "./voice-message.tsx";

export interface MessageEntryProps {
	windowed?: boolean;
	quote?: ReactNode;
	modelStatus?: ReactNode;
	recordingQuote?: ReactNode;
	message: CachedMessage;
	self: boolean;
	sourceOnAvatar?: boolean;
	sharedConversation?: boolean;
	sourceMessages?: ReadonlyMap<string, CachedMessage>;
	showGroupBotStatus?: boolean;
	disconnected: boolean;
	onRetry?: (id: string) => void;
	retrying?: boolean;
	onResend: ((message: CachedMessage) => void) | undefined;
	onOpenMeeting?: (id: string) => void;
	onChooseOption?: ((body: string, cardId: string) => void) | undefined;
	optionReply?: CachedMessage | undefined;
	personId?: string | undefined;
	deviceFiles?: boolean;
	getMenuRows?: () => readonly MessageMenuItem[];
	onMenu?: (target: MessageMenuTarget) => void;
}

export function MessageEntry({
	windowed,
	quote,
	modelStatus,
	recordingQuote,
	message: raw,
	self,
	showGroupBotStatus,
	sourceOnAvatar,
	sharedConversation,
	sourceMessages,
	disconnected,
	onResend,
	onRetry,
	retrying,
	onOpenMeeting,
	onChooseOption,
	optionReply,
	personId,
	deviceFiles = false,
	getMenuRows,
	onMenu,
}: MessageEntryProps) {
	const { t } = useTranslation();
	const message = raw.delegatedByBot ? { ...raw, body: displayBody(raw) } : raw;
	const { attachments, images } = optionCardAttachments(message);
	const attachment = attachments[0];
	const { voice, showVoice } = voicePresentation(message, attachments);
	const local = deviceFiles && !sharedConversation && self && !voice ? localMessageFiles(message, personId) : undefined;
	const displayed = local ? { ...message, body: local.body } : message;
	const showText = displayed.body?.trim() || (message.streaming && message.senderKind !== "bot");
	const failed = self && message.sendFailed && message.senderKind === "person" && personId === message.senderId;
	const retryTranscript =
		self && personId === message.senderId && showVoice && !message.sendFailed && voice?.transcription === "failed";
	const resend =
		retryTranscript && onRetry
			? () => onRetry(message.id)
			: failed && message.clientNonce?.trim() && onResend
				? () => onResend(message)
				: undefined;
	const question = message.questionCard;
	const selected = optionReply && !optionReply.pending && !optionReply.sendFailed ? optionReply.body : null;
	const choose =
		!disconnected && !optionReply && onChooseOption ? (body: string) => onChooseOption(body, message.id) : undefined;
	// A question card's own images are drawn inside the card; only the rest sit beside the bubble.
	const history = Boolean(message.forwardedMessages?.length || message.sharedMinutes);
	const ordinaryAttachments = history ? [] : question ? attachmentsOutsideQuestionCard(message) : attachments;
	const meeting = message.meeting;
	const [readerOrigin, setReaderOrigin] = useState<HTMLElement | null>(null);
	const { ref, placeholder } = useMessageWindow(
		windowed &&
			!history &&
			!recordingQuote &&
			!readerOrigin &&
			!message.pending &&
			!message.sendFailed &&
			!message.streaming &&
			!question &&
			!message.options?.length &&
			!message.attachments.length &&
			!local &&
			!message.releaseUpdate &&
			!message.replyUI &&
			!message.replyTo &&
			message.body
			? message.body
			: undefined,
	);
	// The measured row remains keyboard-reachable. Build its actions only when the bubble is mounted.
	const menuRows = placeholder ? undefined : getMenuRows?.();
	const runStatus = showGroupBotStatus && message.run?.userMessageId === message.id ? message.run.status : undefined;
	// An attachment's own long press or right-click offers its download row, so a message with no text still opens a menu.
	const attachmentMenu =
		Boolean(onMenu) &&
		!question &&
		!message.options?.length &&
		!message.sendFailed &&
		!voice &&
		ordinaryAttachments.length > 0;
	const menuEnabled = Boolean(onMenu) && (Boolean(menuRows?.length) || attachmentMenu);
	const canOpenFullscreen = Boolean(
		!history && showText && message.body && !question && !message.options?.length && !showVoice,
	);
	const { handlers, pressed } = useLongPress(
		menuEnabled && onMenu
			? (point) => {
					const download = attachmentMenu ? getAttachmentDownloadItem(point.target) : undefined;
					const items = [...(download ? [download] : []), ...(menuRows ?? [])];
					if (items.length) onMenu({ ...point, items });
				}
			: undefined,
		ignoreMessagePart,
		canOpenFullscreen ? (bubble) => setReaderOrigin(bubble) : undefined,
	);
	if (placeholder)
		return (
			<article
				key={message.id}
				ref={ref}
				data-message-id={message.id}
				data-message-sender={self ? "self" : "other"}
				data-message-placeholder=""
				style={{ height: placeholder.height }}
				tabIndex={onMenu ? 0 : undefined}
				onFocus={(event) => {
					const row = event.currentTarget;
					revealMessageRow(row);
					row.querySelector<HTMLElement>(".message-bubble")?.focus({ preventScroll: true });
				}}
			>
				<span className="sr-only">{placeholder.text}</span>
			</article>
		);
	const original = menuRows?.find((row) => row.id === "viewInChat");
	const quickActions = original
		? [original, ...messageQuickActions(menuRows)]
		: !self &&
				message.senderKind === "bot" &&
				message.body?.trim() &&
				!voice &&
				!message.outwardDraft &&
				!message.cardId &&
				!message.connectorRequestId &&
				!message.memberCard &&
				!meeting &&
				!message.taskSession &&
				!message.connectorIntake
			? messageQuickActions(menuRows)
			: [];
	const reaction =
		message.senderKind === "person" ? <MessageReaction key={message.id} value={message.reaction} /> : null;
	return (
		<article
			ref={ref}
			key={message.id}
			data-message-id={message.id}
			data-message-sender={self ? "self" : "other"}
			data-long-press={pressed || undefined}
			data-message-has-quick-actions={quickActions.length ? "" : undefined}
			aria-haspopup={menuEnabled ? "menu" : undefined}
			{...handlers}
			className={`group min-w-0 ${original ? "relative" : ""} ${resend ? "grid grid-cols-[auto_minmax(0,auto)] justify-end justify-items-end [&>:not(:first-child)]:col-start-2 [&>.message-bubble]:max-w-full!" : "flex flex-col"} gap-y-[var(--spacing-1)] rounded-[var(--radius-control-sm)] ${self ? "items-end" : "items-start"}`}
		>
			{resend ? (
				<div className="self-center">
					<SendRetry
						retry={resend}
						voice={retryTranscript ? "transcription" : Boolean(voice)}
						disabled={!!retryTranscript && (disconnected || !!retrying || message.run?.canRetry === false)}
					/>
				</div>
			) : null}
			{message.delegatedByBot && !message.recalled && (
				<span className="max-w-full truncate text-caption text-[var(--color-text-secondary)]">
					{t("messages.delegated")} · {message.delegatedByBot.name}
				</span>
			)}
			{message.outwardDraft ? <p className="text-caption">{t("visits.relayPrivateDraft")}</p> : null}
			{message.sharedMinutes ? (
				<SharedMinutes message={message} personId={personId} />
			) : history ? (
				<ForwardedHistory message={message} />
			) : question ? (
				<QuestionCard
					botId={message.senderId}
					id={message.id}
					conversationId={message.conversationId}
					personId={personId}
					card={question}
					createdAt={message.createdAt}
					attachments={message.attachments}
					disconnected={disconnected}
				/>
			) : message.options?.length ? (
				<MessageOptions
					question={message.body}
					options={selected && !message.options.includes(selected) ? [...message.options, selected] : message.options}
					images={images}
					selected={selected}
					onChoose={choose}
				>
					{onChooseOption && !optionReply ? <WrittenReply send={choose} /> : null}
				</MessageOptions>
			) : showVoice && voice && attachment ? (
				<div className="relative flex items-center gap-[var(--spacing-2)]">
					<VoiceMessage
						key={attachment.id}
						attachment={attachment}
						additional={attachments.slice(1)}
						durationMs={voice.durationMs}
						self={self}
					/>
					{reaction}
				</div>
			) : showText ? (
				<MessageBubble as="div" self={self} menu={menuEnabled}>
					{!sourceOnAvatar && self && message.senderKind === "person" && message.channelSource && (
						<ChannelBadge source={message.channelSource} />
					)}
					{message.questionReply?.question ? (
						<blockquote className="m-0 mb-[var(--spacing-2)] whitespace-pre-wrap break-words border-s border-[var(--color-border-subtle)] ps-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
							{message.questionReply.question}
						</blockquote>
					) : null}
					{message.body ? (
						<ConversationMessageBody
							message={displayed}
							recordingQuote={recordingQuote}
							self={self}
							sharedConversation={sharedConversation}
							sourceMessages={sourceMessages}
							deviceFiles={deviceFiles}
							collapse
						/>
					) : (
						<span role="status" className="text-caption text-[var(--color-text-secondary)]">
							{t(disconnected ? "chat.reconnectingReply" : "chat.streaming")}
						</span>
					)}
					{quickActions.length && menuRows && onMenu ? (
						<MessageQuickActions items={quickActions} rows={menuRows} onMenu={onMenu} />
					) : null}
					{reaction}
				</MessageBubble>
			) : null}
			{original && (!showText || showVoice || question || message.options?.length) && menuRows && onMenu ? (
				<MessageQuickActions items={quickActions} rows={menuRows} onMenu={onMenu} />
			) : null}
			{!self && !sharedConversation && message.senderKind === "bot" && message.releaseUpdate?.id ? (
				<ReleaseUpdateCard />
			) : null}
			{quote}
			{!showVoice && modelStatus}
			{message.inRecording && !message.channelSource ? (
				<RecordingLink id={message.inRecording.meetingId} onOpen={onOpenMeeting} />
			) : null}
			{voice || (!ordinaryAttachments.length && !local) ? null : (
				<MessageAttachments
					local={local}
					key={personId}
					attachments={ordinaryAttachments}
					self={self}
					pending={Boolean(message.pending && !message.sendFailed)}
				/>
			)}
			{!showVoice && (runStatus === "queued" || runStatus === "running") ? (
				<span
					role="status"
					className="inline-flex items-center gap-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]"
				>
					{disconnected ? null : <Spinner size="sm" />}
					{t(
						disconnected
							? "chat.reconnectingReply"
							: runStatus === "queued"
								? "chat.groupBotQueued"
								: "chat.groupBotRunning",
					)}
				</span>
			) : null}
			{question || message.options?.length || (!showText && !showVoice) ? reaction : null}
			{message.run?.activity?.length ? (
				<>
					{!sharedConversation && <ReplyReferences run={message.run} />}
					<MessageSources run={message.run} messages={sourceMessages} shared={sharedConversation} />
				</>
			) : null}
			{message.run?.status === "cancelled" && message.body?.trim() ? (
				<span className="text-caption text-[var(--color-text-secondary)]">{t("botStatus.stopped")}</span>
			) : null}
			{message.connectorRequestId ? <ConnectorRequestCard id={message.connectorRequestId} /> : null}
			{message.senderKind === "bot" && message.cardId ? (
				<AgentCardMessage id={message.cardId} disconnected={disconnected} />
			) : null}
			{message.memberCard ? <MemberCardMessage handle={message.memberCard.handle} /> : null}
			{meeting && (onOpenMeeting || message.recordingSync) ? (
				<MeetingMessageCard meeting={meeting} onOpen={onOpenMeeting} self={self} sync={message.recordingSync} />
			) : null}
			{message.taskSession && onOpenMeeting && !message.connectorIntake ? (
				<MeetingMessageCard meeting={message.taskSession} task onOpen={onOpenMeeting} />
			) : null}
			{/* A connector's entry is one card: the import's own facts, which also open the session. */}
			{message.connectorIntake ? (
				<ConnectorIntakeMessageCard
					intake={message.connectorIntake}
					{...(message.taskSession ? { sessionId: message.taskSession.id } : {})}
					{...(onOpenMeeting ? { onOpen: onOpenMeeting } : {})}
				/>
			) : null}
			{failed && !voice && message.storageBlocked ? (
				<div role="alert" className="text-caption text-[var(--color-text-secondary)]">
					<StorageLimitNotice />
				</div>
			) : failed && !voice && !resend ? (
				<SystemNotice as="div" tone="quiet" role="alert">
					{t("chat.sendFailed")}
				</SystemNotice>
			) : null}
			{message.scheduleNotice ? <ScheduleFailureNotice notice={message.scheduleNotice} /> : null}
			{message.burstNotice ? (
				<SystemNotice as="div" tone="quiet" role="note">
					{t("chat.subtaskBurst")}
				</SystemNotice>
			) : null}
			{canOpenFullscreen && message.body && readerOrigin ? (
				<MessageFullscreenReader
					open
					origin={readerOrigin}
					label={t("chat.messageReaderTitle")}
					onClose={() => setReaderOrigin(null)}
				>
					<ConversationMessageBody
						message={displayed}
						recordingQuote={recordingQuote}
						self={self}
						sharedConversation={sharedConversation}
						sourceMessages={sourceMessages}
						deviceFiles={deviceFiles}
					/>
				</MessageFullscreenReader>
			) : null}
		</article>
	);
}

/**
 * A failed reply as one system line, never a bubble: a quota refusal names the pool that ran out so
 * the reader knows what to top up; everything else is one short sentence with no reason code. A
 * reply that said nothing is already replaced by this line, so it carries no bubble of its own.
 */
export function RunFailureNotice({
	quotaRetry,
	compactQuota = false,
	onResumed,
	message,
	repeats,
	retrying,
	onRetry,
}: {
	message: CachedMessage;
	repeats: number | undefined;
	retrying: boolean;
	quotaRetry?: boolean;
	compactQuota?: boolean;
	onResumed?: (runId: string, usedCard: boolean) => void;
	onRetry: (userMessageId: string) => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = resolveLocale(i18n.resolvedLanguage ?? i18n.language);
	const notice = runFailureText(message.run?.failureReason, locale);
	const canRetry = !message.outwardDraft && message.run?.canRetry !== false;
	const legacy = (
		<SystemNotice
			as="div"
			tone={notice.tone}
			role="alert"
			messageId={message.id}
			action={
				canRetry ? (
					<Button variant="link" size="sm" onClick={() => onRetry(message.run?.userMessageId ?? "")} loading={retrying}>
						{t("app.retry")}
					</Button>
				) : null
			}
		>
			{notice.text}
			{repeats && repeats > 1 ? ` · ${t("chat.failureRepeats", { count: repeats })}` : ""}
		</SystemNotice>
	);
	if (quotaRetry && canRetry && message.run?.userMessageId)
		return (
			<QuotaPause
				key={message.run.id}
				compact={compactQuota}
				onResumed={onResumed}
				messageId={message.id}
				userMessageId={message.run.userMessageId}
				runId={message.run.id}
				legacy={legacy}
			/>
		);
	return legacy;
}

/** A plan that never ran: the same system line, with the plan's own title. */
function ScheduleFailureNotice({ notice }: { notice: { title: string; reason: string } }) {
	const { i18n } = useTranslation();
	const failure = scheduleFailureText(
		notice.reason,
		notice.title,
		resolveLocale(i18n.resolvedLanguage ?? i18n.language),
	);
	return (
		<SystemNotice as="div" tone={failure.tone} role="alert">
			{failure.text}
		</SystemNotice>
	);
}

/** Mounted on the owner's input, keyed by run. A normal running reply has no recovery label. */
export function ModelTurnStatus({
	run,
	onStop,
	onRetry,
	retrying,
	disconnected,
}: {
	run: NonNullable<CachedMessage["run"]>;
	onStop: (() => void) | undefined;
	onRetry: (id: string) => void;
	retrying: boolean;
	disconnected: boolean;
}) {
	const { t } = useTranslation();
	const waiting = run.status === "queued" && run.failureReason === "waiting_model";
	const [wasWaiting, setWasWaiting] = useState(waiting);
	useEffect(() => {
		if (waiting) setWasWaiting(true);
	}, [waiting]);
	const failed = run.status === "failed" && run.failureReason === "model_unavailable";
	if (!failed && !waiting && !(wasWaiting && run.status === "running")) return null;
	return (
		<span
			role={failed ? "alert" : "status"}
			className="inline-flex items-center gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]"
		>
			{t(
				failed
					? "models.policy.unavailable"
					: disconnected
						? "chat.reconnectingReply"
						: waiting
							? "models.policy.waiting"
							: "models.policy.resuming",
			)}
			{failed ? (
				run.canRetry !== false && (
					<Button
						variant="link"
						size="sm"
						disabled={disconnected}
						loading={retrying}
						onClick={() => onRetry(run.userMessageId)}
					>
						{t("app.retry")}
					</Button>
				)
			) : onStop ? (
				<Button variant="link" size="sm" onClick={onStop}>
					{t("models.policy.stop")}
				</Button>
			) : null}
		</span>
	);
}
