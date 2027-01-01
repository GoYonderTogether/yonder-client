import { MessageRun, SystemNotice } from "@yonder/chat-presentation";
import type { ItemDetail, Member } from "@yonder/protocol";
import { Button, EmptyState, TaskGlyph } from "@yonder/ui-components";
import { ApiError, useItem, type useItemSession } from "@yonder/ui-data";
import { PageFrame } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { useTranslation } from "react-i18next";
import { itemUnavailable } from "./item-access.ts";
import { focusInChat, isItemSession } from "./item-focus.ts";
import { IntakeSubtitle, ItemIntake } from "./item-intake.tsx";
import { ItemMeetingCard } from "./item-meeting-card.tsx";
import { ItemSessionTitle } from "./item-session-title.tsx";
import { itemFailure } from "./items-format.ts";
import { MessageContent } from "./message-content.tsx";
import { ConversationPage } from "./messages-page.tsx";
import { OutwardRequestCard } from "./outward-request-card.tsx";
import { TaskBubble } from "./static-message-bubble.tsx";
import { taskStatement } from "./task-brief.ts";
import { TaskChatHeader, TaskOutputFiles, useItemControls } from "./task-detail.tsx";
import { TaskProgress } from "./task-progress.tsx";
import { useIntakeWatch } from "./watch-subtitle.ts";

export function ItemDetailPage({
	itemId,
	session,
	readOnly,
	contacts,
	disconnected,
	readActive,
	onOpenConversation,
}: {
	itemId: string;
	session: ReturnType<typeof useItemSession>;
	readOnly?: boolean | undefined;
	contacts?: readonly Member[] | undefined;
	disconnected: boolean;
	readActive: boolean;
	onOpenConversation: (id: string) => void;
}) {
	const { t } = useTranslation();
	const query = useItem(itemId);
	const item =
		!itemUnavailable(query.error) && !query.isPlaceholderData && query.data?.id === itemId ? query.data : undefined;
	const candidate =
		itemUnavailable(session.error) || session.isPlaceholderData ? undefined : session.data?.conversation;
	const mismatch = item && candidate && !isItemSession(item, candidate);
	const unavailable = Boolean(mismatch || readOnly);
	const conversation = unavailable || (item && focusInChat(item)) ? undefined : candidate;
	const sameSession =
		item?.source === "conversation" &&
		item.id === itemId &&
		item.id === item.conversationId &&
		item.id === conversation?.id &&
		!query.isError &&
		!session.isError;
	const watch = useIntakeWatch(sameSession ? itemId : undefined);
	// An import checkpoint can outlive a grant. Its row count is still a fact about this task.
	const intake = sameSession && Boolean(watch || item.progress?.unit === "rows" || item.pause);
	const { actionMenu, actionError } = useItemControls(
		unavailable || !conversation ? undefined : item,
		disconnected || query.isError || session.isError || !conversation,
		intake,
	);
	if (!item)
		return (
			<PageFrame title={t("tasks.itemHeading")}>
				{query.isError ? (
					<EmptyState
						icon={<TaskGlyph size={ICON_SIZE.lg} />}
						title={
							query.error instanceof ApiError && query.error.code === "not_found"
								? t("tasks.itemNotFound")
								: t("app.loadFailed")
						}
						action={
							<Button variant="secondary" onClick={() => void query.refetch()}>
								{t("app.retry")}
							</Button>
						}
					/>
				) : (
					<p role="status" className="text-center text-caption text-[var(--color-text-secondary)]">
						{t("app.loading")}
					</p>
				)}
			</PageFrame>
		);

	if (focusInChat(item))
		return (
			<PageFrame title={t("tasks.itemHeading")} titleAlign="start" afterTopBar={<TaskChatHeader item={item} />}>
				<div className="mx-auto flex w-full max-w-[840px] flex-col gap-[var(--spacing-4)]">
					<TaskProgress key={item.id} item={item} />
					{item.files?.length ? (
						<TaskBubble>
							<TaskOutputFiles paths={item.files} />
						</TaskBubble>
					) : null}
					{readOnly && (
						<SystemNotice as="div" role="note">
							{t("tasks.ownerUnavailable")}
						</SystemNotice>
					)}
				</div>
			</PageFrame>
		);
	const canRename = Boolean(conversation) && (item.source === "meeting" || item.source === "conversation");
	const heading = (
		<TaskChatHeader
			item={item}
			title={<ItemSessionTitle key={item.id} id={item.id} title={item.title} canRename={canRename && !disconnected} />}
			subtitle={intake ? <IntakeSubtitle item={item} watch={watch} /> : null}
			action={actionMenu}
		/>
	);
	const waiting = item.state === "waiting_user";
	const standalone = item.source === "conversation" && item.resultDisplay === "standalone";
	const handIn = standalone && (waiting || item.state === "completed") ? item.result?.trim() : undefined;
	const decision =
		standalone && waiting && !(handIn && "latestSummary" in item && item.latestSummary === item.waitingReason)
			? item.waitingReason?.trim()
			: undefined;
	const hasSeed =
		Boolean(item.files?.length) || item.source === "visit" || item.source === "meeting" || Boolean(item.outwardRequest);
	const conversationFailure = item.source === "conversation" && item.state === "failed" && item.failureReason;
	const activity = taskStatement(item.activity?.currentLabel, item.title);
	const working =
		item.id === itemId &&
		item.state === "running" &&
		!item.endedAt &&
		!disconnected &&
		!query.isError &&
		!query.isPaused &&
		!query.isPlaceholderData &&
		!session.isError &&
		!session.isPaused &&
		!session.isPlaceholderData &&
		sameSession &&
		Boolean(intake || activity);
	const work = working ? { activity: activity ?? t("tasks.intakeState.running") } : undefined;
	const intro =
		intake || hasSeed || handIn || decision || actionError || conversationFailure ? (
			<>
				{actionError}
				{intake ? (
					<ItemIntake item={item} watch={watch} waiting={working} hasResult={Boolean(handIn || decision)} />
				) : null}
				{handIn || decision ? (
					<TaskBubble scope={conversation?.id} id={`${item.id}-hand-in`}>
						<section className="flex min-w-0 flex-col gap-[var(--spacing-2)] [overflow-wrap:anywhere]">
							<h2 className="font-medium">{t(waiting ? "tasks.needsYou" : "tasks.itemResult")}</h2>
							{decision ? <MessageContent body={decision} /> : null}
							{handIn && handIn !== decision ? <MessageContent body={handIn} /> : null}
						</section>
					</TaskBubble>
				) : null}
				{hasSeed && !(item.source === "meeting" && itemUnavailable(session.error)) ? (
					<ItemIntroduction scope={conversation?.id} item={item} onOpenConversation={onOpenConversation} />
				) : null}
				{conversationFailure ? <ItemFailureNotice reason={conversationFailure} /> : null}
			</>
		) : null;

	const empty =
		item.source === "conversation" && !standalone && !intake && item.state === "completed" && item.result?.trim() ? (
			<TaskBubble scope={conversation?.id} id={`${item.id}-result`}>
				<MessageContent body={item.result} />
			</TaskBubble>
		) : null;
	return conversation ? (
		<ConversationPage
			key={conversation.id}
			conversationId={conversation.id}
			disconnected={disconnected}
			readActive={readActive}
			contacts={contacts}
			item={{ conversation, heading, intro, empty, waiting: work }}
		/>
	) : (
		<PageFrame title={t("tasks.itemHeading")} titleAlign="start" afterTopBar={heading}>
			<div className="mx-auto flex w-full max-w-[840px] flex-col gap-[var(--spacing-4)]">
				{intro}
				{unavailable && empty}
				{unavailable ? (
					<SystemNotice as="div" role="note">
						{t("tasks.ownerUnavailable")}
					</SystemNotice>
				) : session.isError || query.isError ? (
					<EmptyState
						icon={<TaskGlyph size={ICON_SIZE.lg} />}
						title={t("app.loadFailed")}
						action={
							<Button variant="secondary" onClick={() => void (query.isError ? query.refetch() : session.refetch())}>
								{t("app.retry")}
							</Button>
						}
					/>
				) : (
					<p role="status" className="text-center text-caption text-[var(--color-text-secondary)]">
						{t("chat.loadingHistory")}
					</p>
				)}
			</div>
		</PageFrame>
	);
}

function ItemIntroduction({
	scope,
	item,
	onOpenConversation,
}: {
	scope: string | undefined;
	item: ItemDetail;
	onOpenConversation: (id: string) => void;
}) {
	const { t } = useTranslation();
	const owner = item.outwardRequest?.owner;
	const ownerReply = Boolean(owner && item.outwardRequest?.decision === "reply");
	return (
		<>
			{item.source === "meeting" ? (
				<TaskBubble>
					<ItemMeetingCard id={item.id} title={item.title} />
				</TaskBubble>
			) : null}
			{item.outwardRequest && scope ? (
				<MessageRun as="div" self={false}>
					<OutwardRequestCard
						card={item.outwardRequest}
						conversationId={item.conversationId}
						openLinked={owner ? () => onOpenConversation(owner.visitConversationId) : undefined}
					/>
				</MessageRun>
			) : owner?.question ? (
				<TaskBubble>
					<MessageContent body={owner.question} />
				</TaskBubble>
			) : null}
			{item.source === "visit" && scope && item.conversationId && !owner ? (
				<Button variant="link" className="self-start" onClick={() => onOpenConversation(item.conversationId)}>
					{t("me.reference.chat")}
				</Button>
			) : null}
			{item.source !== "conversation" && item.state !== "waiting_user" && item.failureReason ? (
				<ItemFailureNotice reason={item.failureReason} />
			) : null}
			{item.source === "visit" && item.result ? (
				<TaskBubble self={ownerReply} scope={scope} id={`${item.id}-result`}>
					<MessageContent body={item.result} fromPerson={ownerReply} />
				</TaskBubble>
			) : null}
			{item.files?.length ? (
				<TaskBubble>
					<TaskOutputFiles paths={item.files} />
				</TaskBubble>
			) : null}
		</>
	);
}

function ItemFailureNotice({ reason }: { reason: string }) {
	const { i18n } = useTranslation();
	const failure = itemFailure(reason, i18n.resolvedLanguage ?? i18n.language);
	return (
		<SystemNotice as="div" tone={failure.tone} role="note">
			{failure.text}
		</SystemNotice>
	);
}
