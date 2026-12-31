import {
	groupMessages,
	isConnectorIntakeCard,
	isRecordingNoteCard,
	isSilentFailure,
	isTwoPartyAgentChat,
	openLegacyOptionId,
	optionCardState,
	ownedBotFor,
} from "@yonder/chat-model";
import { MessageRun, MessageTime } from "@yonder/chat-presentation";
import type { Conversation, Member } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";
import { resolveLocale } from "@yonder/ui-i18n";
import { MAIN_CONVERSATION } from "@yonder/ui-shell";
import { RotateCcw } from "lucide-react";
import { Fragment, useCallback, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { ComposerQuoteContext, splitExcerpt } from "../app/composer-quote.tsx";
import { share } from "../features/me/components/quota-share.ts";
import { FeishuAttemptCard, QuotaPause, QuotaReceipt } from "../features/me/index.ts";
import { BotName, systemEventText } from "../features/members/index.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { type AttachmentActions, AttachmentMenu, failedAttachment } from "./attachment-decision.tsx";
import { SourceAvatar } from "./channel-source.tsx";
import {
	MessageEntry,
	type MessageEntryProps,
	ModelTurnStatus,
	RunFailureNotice,
} from "./conversation-message-entry.tsx";
import {
	isOwnedBotChat,
	type MessageActions,
	messageCanForward,
	messageCanShowInChat,
	messageHasMenu,
	messageMenuRows,
} from "./conversation-message-menu-rows.tsx";
import { SystemLine } from "./conversation-system-line.tsx";
import { FriendRequestCard } from "./friend-request-card.tsx";
import { MessageActionIcon } from "./message-action-icon.tsx";
import { MessageContent } from "./message-content.tsx";
import { MessageMenu, type MessageMenuItem, type MessageMenuTarget } from "./message-menu.tsx";
import { MessageQuote, quoteSnippet } from "./message-quote.tsx";
import { MessageSelectionBar, SelectableMessage, useMessageSelection } from "./message-selection.tsx";
import { messageTopics } from "./message-topics.ts";
import { OutwardRequestCard } from "./outward-request-card.tsx";
import { quotaFailure, quotaTurns } from "./quota-turns.ts";
import { recordingQuoteContent } from "./recording-quote.tsx";
import { SenderAvatar } from "./sender-avatar.tsx";

const dividerClass = "mx-auto text-center text-caption text-[var(--color-text-tertiary)]";

export { isOwnedBotChat, messageMenuRows } from "./conversation-message-menu-rows.tsx";

/** Sender identity belongs to a consecutive run, shared by text and attachment messages. */
export function ConversationMessages({
	items,
	optionHistory = items,
	hasFullHistory,
	conversation,
	person,
	bot,
	turns = quotaTurns(items, person?.id),
	lowQuota,
	onOpenQuota,
	contacts,
	onOpenRelated,
	onOpenMember,
	onMention,
	messageActions,
	onJumpToQuote,
	onShowInChat,
	onStopFor,
	onStopModelFor,
	selectionSlot,
	attachmentActions,
	...actions
}: Omit<
	MessageEntryProps,
	"quote" | "recordingQuote" | "message" | "self" | "showGroupBotStatus" | "optionReply" | "getMenuRows" | "onMenu"
> & {
	attachmentActions?: AttachmentActions;
	items: CachedMessage[];
	optionHistory?: CachedMessage[] | undefined;
	turns?: ReturnType<typeof quotaTurns>;
	lowQuota?: { messageId: string; percent: number } | undefined;
	onOpenQuota?: () => void;
	hasFullHistory: boolean;
	conversation: Conversation;
	person?: Member | undefined;
	bot?: Member | undefined;
	contacts?: readonly Member[] | undefined;
	onOpenRelated?: (id: string) => void;
	/** A sender's avatar opens who they are, as in QQ and WeChat (profile-entry matrix 第二节). */
	onOpenMember?: ((memberId: string) => void) | undefined;
	onMention?: ((memberId: string, displayName: string) => void) | undefined;
	onJumpToQuote?: (id: string, keyboard: boolean, button: HTMLButtonElement, excerpt?: string) => void;
	onShowInChat?: (id: string) => void;
	onStopFor?: (message: CachedMessage) => (() => void) | undefined;
	onStopModelFor?: (message: CachedMessage) => (() => void) | undefined;
	messageActions?: MessageActions;
	selectionSlot?: HTMLElement | null;
	onRetry: (userMessageId: string) => void;
	retrying: boolean;
}) {
	const { t, i18n } = useTranslation();
	const locale = resolveLocale(i18n.resolvedLanguage ?? i18n.language);
	const notice = useAppNotice();
	const draft = useContext(ComposerQuoteContext);
	const ownedBotChat = isOwnedBotChat(conversation, person, bot, contacts);
	const senderName = (id: string) =>
		conversation.members.find((member) => member.memberId === id)?.displayName ||
		(id === person?.id ? person.displayName : id === bot?.id ? bot.displayName : undefined) ||
		contacts?.find((member) => member.id === id)?.displayName ||
		t("chat.unknownSender");
	const [menu, setMenu] = useState<(MessageMenuTarget & { failed?: CachedMessage }) | null>(null);
	const selection = useMessageSelection(items);
	const windowed = items.length >= 80 && !selection.active;
	const menuId = menu?.from.closest<HTMLElement>("[data-message-id]")?.dataset.messageId;
	const closeMenu = useCallback(() => setMenu(null), []);
	const visitRole = conversation.visit?.role;
	const deviceFiles = Boolean(
		person &&
			!conversation.visit &&
			conversation.kind !== "system" &&
			conversation.members.some((member) => member.kind === "bot") &&
			conversation.members.every(
				(member) => member.memberId === person.id || ownedBotFor(member.memberId, person.id, bot, contacts),
			),
	);
	const showAvatars = !isTwoPartyAgentChat(conversation, person?.id);
	const optionCards = optionCardState(optionHistory, person?.id);
	const openOption = openLegacyOptionId(optionHistory, person?.id, conversation.id, optionCards);
	function resend(message: CachedMessage) {
		if (!message.clientNonce?.startsWith("option:")) return actions.onResend;
		const { body } = message;
		if (
			!openOption ||
			!body ||
			!message.sendFailed ||
			message.senderId !== person?.id ||
			message.conversationId !== conversation.id ||
			message.clientNonce !== `option:${openOption}` ||
			actions.disconnected ||
			!actions.onChooseOption
		)
			return undefined;
		return actions.onResend;
	}
	const delivered = new Set<string>();
	const sourceMessages = new Map<string, CachedMessage>();
	const [receipt, setReceipt] = useState<{ prompt: string; runId: string; usedCard: boolean }>();
	const resumed = receipt && turns.latest.get(receipt.prompt)?.run;
	const voiceMessages = new Map<string, boolean>();
	const drafts = new Map<string, string>();
	const linkedTopics = messageTopics(items);
	for (const item of items) {
		if (!item.recalled) sourceMessages.set(item.id, item);
		if (item.senderId === person?.id && item.voice && item.attachments.length)
			voiceMessages.set(item.id, item.voice.transcription === "failed" || item.voice.transcription === "pending");
		if (item.outwardRequest?.result && item.replyToId) delivered.add(item.replyToId);
		if (
			item.outwardDraft &&
			item.run?.status === "completed" &&
			item.replyToId &&
			item.body?.trim() &&
			item.body.length <= 8000
		)
			drafts.set(item.replyToId, item.body);
	}
	if (conversation.kind === "system")
		return items.map((message) => (
			<div key={message.id} data-message-id={message.id}>
				{message.friendRequestId ? (
					<FriendRequestCard id={message.friendRequestId} />
				) : message.body ? (
					<MessageContent body={message.body} />
				) : null}
			</div>
		));
	const visibleItems = delivered.size ? items.filter((item) => item.recalled || !delivered.has(item.id)) : items;
	// groupMessages skips unrenderable rows before it decides dividers and sender runs.
	const rendering = {
		systemText: (event: NonNullable<CachedMessage["system"]>) => systemEventText(event, t),
		agentCards: true,
		recordingNotes: Boolean(actions.onOpenMeeting) || items.some((item) => item.recordingSync),
		taskSessions: Boolean(actions.onOpenMeeting),
		connectorIntakeOwnerLayout: true,
		recordingNoteOwnerLayout: ownedBotChat,
	};
	// Keep a recalled message in the same timeline position, outside any sender run.
	const timeline = visibleItems.map((item): CachedMessage => (item.recalled ? { ...item, type: "system" } : item));
	const blocks = groupMessages(timeline, hasFullHistory, rendering).map((block) => {
		if ("time" in block)
			return (
				<MessageTime
					key={`time-${block.messageId}`}
					at={block.time}
					locale={locale}
					atStart={block.atStart}
					render={(text) => (
						<time dateTime={block.time.toISOString()} className={dividerClass}>
							{text}
						</time>
					)}
				/>
			);
		const run = block.run;
		const first = run[0];
		if (!first) return null;
		if (first.recalled)
			return (
				<SystemLine
					key={first.id}
					message={first}
					recalledText={t(
						first.recalled.by === "owner" && first.senderId !== conversation.ownerId
							? "chat.recalledOwner"
							: first.senderId === person?.id
								? "chat.recalledSelf"
								: "chat.recalledSender",
						{ name: senderName(first.senderId) },
					)}
				/>
			);
		if (first.type === "system") return <SystemLine key={first.id} message={first} />;
		const ownerNote = ownedBotChat && isRecordingNoteCard(first);
		const standalone = Boolean(person && (ownerNote || isConnectorIntakeCard(first)));
		const self = standalone || first.senderId === person?.id;
		// Quota actions belong to the failed turn, even when the Bot wrote no reply.
		const spoken = run.filter((message) => !isSilentFailure(message));
		const notices = run
			.filter((message) => {
				const { run } = message;
				if (run?.status !== "failed") return false;
				if (
					ownedBotChat &&
					run.failureReason === "model_unavailable" &&
					sourceMessages.get(run.userMessageId)?.senderId === person?.id &&
					!message.outwardDraft
				)
					return false;
				if (quotaFailure(message) && run.userMessageId && turns.latest.get(run.userMessageId)?.id !== message.id)
					return false;
				// Retrying creates another run. Old speech failures must stay hidden when the original clip becomes text.
				const waitingForText = voiceMessages.get(run.userMessageId);
				return waitingForText === undefined || (!waitingForText && !run.failureReason?.startsWith("speech_"));
			})
			.map((message) => (
				<RunFailureNotice
					quotaRetry={turns.cards.has(message.id)}
					compactQuota={message.id !== turns.expanded}
					onResumed={(runId, usedCard) => {
						if (message.run) setReceipt({ prompt: message.run.userMessageId, runId, usedCard });
					}}
					key={message.id}
					message={message}
					repeats={block.repeats?.get(message.id)}
					retrying={actions.retrying}
					onRetry={actions.onRetry}
				/>
			));
		if (
			receipt &&
			resumed?.id === receipt.runId &&
			resumed.status !== "failed" &&
			resumed.status !== "cancelled" &&
			run.some((message) => message.id === receipt.prompt && !message.recalled)
		) {
			notices.push(<QuotaReceipt key={receipt.runId} usedCard={receipt.usedCard} />);
		}
		const peer = conversation.members.find((member) => member.memberId === first.senderId);
		const member = peer ?? (self ? person : first.senderId === bot?.id ? bot : undefined);
		const name = member?.displayName || t("chat.unknownSender");
		const mention =
			conversation.kind === "group" && !conversation.closedReason && person && !self && peer && onMention
				? () => onMention(peer.memberId, name)
				: undefined;
		// A single sender run can contain both app and external messages.
		// A shared badge is accurate only if every message came through the same channel.
		const source =
			self &&
			first.senderKind === "person" &&
			showAvatars &&
			first.channelSource &&
			spoken.every((item) => item.channelSource === first.channelSource)
				? first.channelSource
				: undefined;
		const entries = spoken.map((message) => {
			const quotaAlert = ownedBotChat ? turns.notices.get(message.id) : undefined;
			if (quotaAlert === null) return <span key={message.id} data-message-id={message.id} hidden />;
			if (quotaAlert)
				return (
					<QuotaPause key={message.id} messageId={message.id} notice={quotaAlert} onOpenTask={actions.onOpenMeeting} />
				);

			if (message.friendRequestId || message.channelAttemptId)
				return (
					<div key={message.id} data-message-id={message.id}>
						{message.friendRequestId ? (
							<FriendRequestCard id={message.friendRequestId} />
						) : message.channelAttemptId ? (
							<FeishuAttemptCard id={message.channelAttemptId} />
						) : null}
					</div>
				);
			const request = message.outwardRequest;
			if (request) {
				const linked = request.owner?.visitConversationId ?? (visitRole === "host" ? MAIN_CONVERSATION : null);
				return (
					<div key={message.id} data-message-id={message.id}>
						<OutwardRequestCard
							card={request}
							conversationId={conversation.id}
							body={message.body}
							draft={drafts.get(message.id)}
							canCancel={visitRole === "visitor"}
							openLinked={linked && onOpenRelated ? () => onOpenRelated(linked) : undefined}
						/>
					</div>
				);
			}
			const onStop = onStopFor?.(message);
			const excerpt = message.replyTo && message.body ? splitExcerpt(message.body) : undefined;
			const visibleMessage = excerpt ? { ...message, body: excerpt.text } : message;
			const linkedTopic = conversation.isPrimary && ownedBotChat ? linkedTopics.single(message.id) : undefined;
			const onQuote =
				!message.recordingSync && draft?.conversationId === conversation.id
					? (selected?: string) =>
							draft.setQuote({
								senderName: senderName(message.senderId),
								direct: conversation.kind === "direct",
								replyTo: {
									id: message.id,
									senderId: message.senderId,
									snippet: selected ?? quoteSnippet(visibleMessage),
								},
								...(selected ? { excerpt: selected } : {}),
								...(linkedTopic ? { topic: linkedTopic } : {}),
							})
					: undefined;
			const menuContext = {
				onOpenItem: actions.onOpenMeeting,
				topics: linkedTopics.all(message.id),
				onStop,
				onShowInChat,
				conversation,
				personId: person?.id,
				ownedBotChat,
				mention,
				actions: messageActions,
				onQuote: onQuote
					? () => {
							onQuote();
							draft?.focusEditor?.();
						}
					: undefined,
				onCopied: (ok: boolean) =>
					notice({
						key: "message-menu-copy",
						text: t(ok ? "app.copied" : "landing.copyFailed"),
						tone: ok ? "info" : "error",
					}),
			};
			const replyTo = message.replyTo && excerpt ? { ...message.replyTo, snippet: excerpt.excerpt } : message.replyTo;
			const selectable = Boolean(!message.recordingSync && messageActions?.forwardMany && messageCanForward(message));
			const failed =
				attachmentActions && self && actions.onResend && failedAttachment(message, person?.id, conversation.id);
			const getMenuRows = (): MessageMenuItem[] => {
				if (failed)
					return [
						{
							id: "resend",
							label: t("composerAttachments.resend"),
							icon: <RotateCcw size={16} />,
							run: () => actions.onResend?.(message),
						},
					];
				const rows = messageMenuRows(visibleMessage, t, menuContext);
				if (selectable)
					rows.push({
						id: "select",
						label: t("chat.selectMessages"),
						icon: <MessageActionIcon name="select" />,
						run: () => selection.toggle(message.id),
					});
				return rows;
			};
			const reply = self && ownedBotChat ? turns.latest.get(message.id) : undefined;
			const step = reply?.run;
			const entry = (
				<MessageEntry
					key={message.id}
					message={visibleMessage}
					modelStatus={
						reply &&
						!reply.outwardDraft &&
						step &&
						(step.status === "queued" ||
							(step.status === "running" && !reply.body?.trim()) ||
							(step.status === "failed" && step.failureReason === "model_unavailable")) ? (
							<ModelTurnStatus
								key={step.id}
								run={step}
								onStop={onStopModelFor?.(reply)}
								onRetry={actions.onRetry}
								retrying={actions.retrying}
								disconnected={actions.disconnected}
							/>
						) : null
					}
					windowed={windowed && menuId !== message.id}
					self={self}
					{...actions}
					recordingQuote={
						message.recordingQuote &&
						person &&
						ownedBotChat &&
						conversation.isPrimary &&
						!conversation.closedReason &&
						!actions.disconnected &&
						message.conversationId === conversation.id &&
						peer?.kind === "bot" &&
						peer.memberId === message.senderId
							? recordingQuoteContent(visibleMessage, person.id, menuContext.onQuote)
							: null
					}
					sourceOnAvatar={Boolean(source)}
					sourceMessages={sourceMessages}
					sharedConversation={conversation.kind === "group" || Boolean(conversation.visit)}
					showGroupBotStatus={conversation.kind === "group" && self}
					personId={person?.id}
					deviceFiles={deviceFiles}
					onChooseOption={message.id === openOption ? actions.onChooseOption : undefined}
					onResend={failed ? () => actions.onResend?.(message) : resend(message)}
					optionReply={optionCards.replies.get(message.id)}
					{...(!selection.active &&
					!message.recordingSync &&
					(failed || onStop || messageHasMenu(message) || (onShowInChat && messageCanShowInChat(message, conversation)))
						? {
								getMenuRows,
								onMenu: (target: MessageMenuTarget) => {
									if (failed) return setMenu({ ...target, failed: message });
									const fresh = messageMenuRows(message, t, menuContext);
									const items = target.items.filter(
										({ id }) => id === "download" || id === "select" || fresh.some((item) => item.id === id),
									);
									if (items.length) setMenu({ ...target, items, onQuote });
								},
							}
						: {})}
					quote={
						replyTo ? (
							<MessageQuote
								replyTo={replyTo}
								source={excerpt ? undefined : sourceMessages.get(replyTo.id)}
								senderName={senderName(replyTo.senderId)}
								onJump={
									message.conversationId === conversation.id && onJumpToQuote
										? (id, keyboard, button) => onJumpToQuote(id, keyboard, button, excerpt?.excerpt)
										: undefined
								}
							/>
						) : null
					}
				/>
			);
			return messageActions?.forwardMany ? (
				<SelectableMessage
					key={message.id}
					active={selection.active}
					self={self}
					selectable={selectable}
					checked={selection.has(message.id)}
					onChange={() => selection.toggle(message.id)}
				>
					{entry}
				</SelectableMessage>
			) : (
				entry
			);
		});
		if (lowQuota && onOpenQuota && ownedBotChat && !turns.notices.has(lowQuota.messageId)) {
			const index = spoken.findIndex((m) => m.id === lowQuota.messageId);
			if (index !== -1)
				entries.splice(
					index + 1,
					0,
					<button
						key="quota-reminder"
						type="button"
						aria-description={t("me.quota.viewQuota")}
						className={`${dividerClass} group/quota relative cursor-pointer rounded-[var(--radius-control-sm)] py-[var(--spacing-3)] transition-colors hover:text-[var(--color-text-secondary)] focus-visible:text-[var(--color-text-secondary)]`}
						onClick={onOpenQuota}
					>
						{t("me.quota.lowReminder", { amount: share(lowQuota.percent, 100, locale) })}
						<span
							aria-hidden
							className="pointer-events-none absolute bottom-[calc(100%-var(--spacing-1))] left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-[var(--radius-control-sm)] bg-[var(--color-text-primary)] px-[var(--spacing-2)] py-[var(--spacing-1)] text-[var(--color-bg-base)] shadow-[var(--shadow-sm)] group-hover/quota:block group-focus-visible/quota:block"
						>
							{t("me.quota.viewQuota")}
						</span>
					</button>,
				);
		}
		if (!spoken.length) return <Fragment key={first.id}>{notices}</Fragment>;
		if (standalone && person)
			return (
				<MessageRun key={first.id} as="div" self senderId={ownerNote ? person.id : first.senderId}>
					{entries}
				</MessageRun>
			);
		const owner = first.senderKind === "person" && first.senderId === conversation.ownerId;
		const face = (
			<SourceAvatar
				memberId={member ? first.senderId : undefined}
				source={source}
				name={name}
				src={member?.avatarUrl}
				color={member?.avatarColor}
				kind={member?.kind ?? first.senderKind}
				size={32}
			/>
		);
		const sender =
			conversation.kind === "group" ? (
				<span data-message-sender-header className="min-w-0 text-start text-caption text-[var(--color-text-secondary)]">
					{first.senderKind === "bot" ? (
						<BotName
							name={
								<span data-message-sender-name title={name} className="inline-block max-w-full align-top">
									{name}
								</span>
							}
							ownedBot={ownedBotFor(first.senderId, person?.id, bot, contacts)}
							owner={peer?.botOwner}
						/>
					) : owner ? (
						<span className="message-run-owner">
							<span data-message-sender-name title={name} className="message-run-name">
								{name}
							</span>
							<span data-message-group-owner className="message-run-owner-badge">
								{t("members.group.owner")}
							</span>
						</span>
					) : (
						<span data-message-sender-name title={name} className="message-run-name">
							{name}
						</span>
					)}
				</span>
			) : null;
		const profile =
			showAvatars && member && onOpenMember ? (
				<SenderAvatar
					name={name}
					face={face}
					sender={sender}
					onOpen={() => onOpenMember(first.senderId)}
					onMention={mention}
					onMenu={setMenu}
				/>
			) : null;
		return (
			<Fragment key={first.id}>
				<MessageRun
					as="div"
					self={self}
					senderId={first.senderId}
					avatar={showAvatars && !(profile && sender) ? (profile ?? face) : null}
					sender={profile ? null : sender}
					identity={sender ? profile : null}
				>
					{entries}
				</MessageRun>
				{notices}
			</Fragment>
		);
	});
	return (
		<>
			{blocks}
			{selection.active && messageActions?.forwardMany ? (
				<MessageSelectionBar
					count={selection.messages.length}
					slot={selectionSlot ?? null}
					onCancel={selection.clear}
					onForward={() => messageActions.forwardMany?.(selection.messages, selection.clear)}
				/>
			) : null}
			{menu?.failed ? (
				attachmentActions &&
				items.includes(menu.failed) &&
				failedAttachment(menu.failed, person?.id, conversation.id) ? (
					<AttachmentMenu
						key={menu.failed.id}
						message={menu.failed}
						target={menu}
						actions={attachmentActions}
						close={closeMenu}
					/>
				) : null
			) : menu ? (
				<MessageMenu target={menu} onClose={closeMenu} />
			) : null}
		</>
	);
}
