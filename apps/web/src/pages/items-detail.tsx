import { MessageRun, SystemNotice } from "@yonder/chat-presentation";
import type { ItemDetail } from "@yonder/protocol";
import { Button, EmptyState, IconButton, TaskGlyph } from "@yonder/ui-components";
import { ApiError, useItem, type useItemSession } from "@yonder/ui-data";
import { PageFrame, useOptionalSidePanel, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { CircleCheck, CircleX, Clock3, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { itemUnavailable } from "./item-access.ts";
import { IntakeSubtitle, ItemIntake } from "./item-intake.tsx";
import { ItemMeetingCard } from "./item-meeting-card.tsx";
import { ItemSessionTitle } from "./item-session-title.tsx";
import { itemFailure, itemGroup, itemTimeLabel, itemTrailingKey, localDay } from "./items-format.ts";
import { MessageContent } from "./message-content.tsx";
import { ConversationPage } from "./messages-page.tsx";
import { OutwardRequestCard } from "./outward-request-card.tsx";
import { StaticMessageBubble } from "./static-message-bubble.tsx";
import { taskStatement } from "./task-brief.ts";
import { TaskOutputFiles, useItemControls, useOpenTaskDetail } from "./task-detail.tsx";
import { isReadingTask, TaskReading } from "./task-reading.tsx";
import { useIntakeWatch } from "./watch-subtitle.ts";

export function ItemDetailPage({
	itemId,
	session,
	disconnected,
	readActive,
	onOpenConversation,
}: {
	itemId: string;
	session: ReturnType<typeof useItemSession>;
	disconnected: boolean;
	readActive: boolean;
	onOpenConversation: (id: string) => void;
}) {
	const { t, i18n } = useTranslation();
	const query = useItem(itemId);
	const side = useOptionalSidePanel();
	const openTaskDetail = useOpenTaskDetail();
	const { mode } = useShellChrome();
	const opened = useRef<string | null>(null);
	const item = itemUnavailable(query.error) ? undefined : query.data;
	const conversation = itemUnavailable(session.error) ? undefined : session.data?.conversation;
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
	const { actionMenu, actionError } = useItemControls(item, disconnected, intake);
	const locale = i18n.resolvedLanguage ?? i18n.language;
	// Only open on initial entry. Closing the pane or receiving new data must not reopen it.
	useEffect(() => {
		if (!item || !conversation || !side || opened.current === item.id) return;
		opened.current = item.id;
		if (mode === "wide" && !intake) openTaskDetail(item.id, item.title);
	}, [item, conversation, mode, side, intake, openTaskDetail]);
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

	const canRename = Boolean(conversation) && (item.source === "meeting" || item.source === "conversation");
	const timing = intake ? (
		<IntakeSubtitle item={item} watch={watch} />
	) : (
		<ItemTiming item={item} locale={locale} t={t} />
	);
	const title = (
		<ItemSessionTitle key={item.id} id={item.id} title={item.title} canRename={canRename && !disconnected} />
	);
	// On phones the Bot shares only the title line. Keep the full width for the time range below it.
	const renderTitle = (identity?: ReactNode) => (
		<div className="flex min-w-0 items-center gap-[var(--spacing-2)]">
			{mode !== "mobile" && identity}
			<div className="flex min-w-0 flex-col gap-[calc(var(--spacing-1)/2)]">
				{mode === "mobile" && identity ? (
					<div className="flex min-w-0 items-center gap-[var(--spacing-1)]">
						{identity}
						{title}
					</div>
				) : (
					title
				)}
				{timing}
			</div>
		</div>
	);
	const detailsButton = side ? (
		<IconButton
			size="sm"
			data-item-details-toggle
			aria-label={t("tasks.topicDetails")}
			title={t("tasks.topicDetails")}
			onClick={() => openTaskDetail(item.id, item.title)}
		>
			<SlidersHorizontal size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />
		</IconButton>
	) : null;
	const action =
		detailsButton || actionMenu ? (
			<div className="flex items-center gap-[var(--spacing-1)]">
				{detailsButton}
				{actionMenu}
			</div>
		) : null;
	const waiting = item.state === "waiting_user";
	const standalone = item.source === "conversation" && item.resultDisplay === "standalone";
	const handIn = standalone && (waiting || item.state === "completed") ? item.result?.trim() : undefined;
	const decision =
		standalone && waiting && !(handIn && "latestSummary" in item && item.latestSummary === item.waitingReason)
			? item.waitingReason?.trim()
			: undefined;
	const hasSeed =
		isReadingTask(item) ||
		Boolean(item.files?.length) ||
		(item.source !== "conversation" &&
			(item.source === "meeting" || item.instruction || item.outwardRequest || item.failureReason || item.result));
	const conversationFailure = item.source === "conversation" && item.state === "failed" && item.failureReason;
	const activity = taskStatement(item.activity?.currentLabel, item.title);
	const isolatedSession = Boolean(conversation?.id && conversation.id !== item.conversationId);
	const background =
		item.source === "conversation"
			? sameSession && Boolean(intake || activity)
			: (item.source === "subtask" || item.source === "schedule_run") && isolatedSession;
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
		background;
	const work = working
		? item.source === "conversation"
			? { activity: activity ?? t("tasks.intakeState.running") }
			: activity
				? { activity }
				: {}
		: undefined;
	const intro =
		intake || hasSeed || handIn || decision || actionError || conversationFailure ? (
			<>
				{actionError}
				{intake ? (
					<ItemIntake item={item} watch={watch} waiting={working} hasResult={Boolean(handIn || decision)} />
				) : null}
				{handIn || decision ? (
					<MessageRun as="div" self={false}>
						<StaticMessageBubble self={false} scope={conversation?.id} id={`${item.id}-hand-in`}>
							<section className="flex min-w-0 flex-col gap-[var(--spacing-2)] [overflow-wrap:anywhere]">
								<h2 className="font-medium">{t(waiting ? "tasks.needsYou" : "tasks.itemResult")}</h2>
								{decision ? <MessageContent body={decision} /> : null}
								{handIn && handIn !== decision ? <MessageContent body={handIn} /> : null}
							</section>
						</StaticMessageBubble>
					</MessageRun>
				) : null}
				{hasSeed && !(item.source === "meeting" && itemUnavailable(session.error)) ? (
					<ItemIntroduction scope={conversation?.id} item={item} onOpenConversation={onOpenConversation} />
				) : null}
				{conversationFailure ? <ItemFailureNotice reason={conversationFailure} /> : null}
			</>
		) : null;

	return conversation ? (
		<ConversationPage
			key={conversation.id}
			conversationId={conversation.id}
			disconnected={disconnected}
			readActive={readActive}
			item={{ conversation, renderTitle, action, intro, waiting: work }}
		/>
	) : (
		<PageFrame title={renderTitle()} titleAlign="start" action={action}>
			<div className="flex flex-col gap-[var(--spacing-4)]">
				{intro}
				{session.isError ? (
					<EmptyState
						icon={<TaskGlyph size={ICON_SIZE.lg} />}
						title={t("app.loadFailed")}
						action={
							<Button variant="secondary" onClick={() => void session.refetch()}>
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

function ItemTiming({
	item,
	locale,
	t,
}: {
	item: ItemDetail;
	locale: string;
	t: ReturnType<typeof useTranslation>["t"];
}) {
	const Status =
		item.state === "completed" ? CircleCheck : item.state === "failed" || item.state === "cancelled" ? CircleX : Clock3;
	const dates = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric" });
	const start = new Date(item.startedAt);
	const end = item.endedAt ? new Date(item.endedAt) : null;
	const group = itemGroup(item.startedAt, new Date());
	const day =
		group === "earlier" ? dates.format(start) : t(group === "today" ? "tasks.itemsToday" : "tasks.itemsYesterday");
	const started = itemTimeLabel(item.startedAt, locale);
	const ended = item.endedAt ? itemTimeLabel(item.endedAt, locale) : null;
	const endDay = end && localDay(end) !== localDay(start) ? dates.format(end) : null;
	const word =
		item.resultDisplay === "standalone" &&
		item.state === "waiting_user" &&
		(item.result?.trim() || item.waitingReason?.trim())
			? null
			: itemTrailingKey(item);
	return (
		<div className="flex min-w-0 items-center gap-[var(--spacing-1)] text-caption font-normal text-[var(--color-text-secondary)]">
			<Status size={14} aria-hidden="true" className="shrink-0" />
			{word ? (
				<>
					<span className="shrink-0">{t(word)}</span>
					<span aria-hidden="true">·</span>
				</>
			) : null}
			<span className="truncate">
				<time dateTime={item.startedAt} title={t("tasks.itemStartedAt", { at: `${dates.format(start)} ${started}` })}>
					{day} {started}
				</time>
				{item.endedAt && end && ended ? (
					<>
						<span aria-hidden="true"> – </span>
						<time dateTime={item.endedAt} title={t("tasks.itemEndedAt", { at: `${dates.format(end)} ${ended}` })}>
							{endDay ? `${endDay} ` : ""}
							{ended}
						</time>
					</>
				) : null}
			</span>
		</div>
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
	return (
		<>
			{item.source === "meeting" ? (
				<ItemMeetingCard id={item.id} title={item.title} />
			) : item.source === "visit" && item.instruction ? (
				<MessageRun as="div" self>
					<StaticMessageBubble self scope={scope} id={`${item.id}-instruction`}>
						<MessageContent body={item.instruction} fromPerson />
					</StaticMessageBubble>
				</MessageRun>
			) : null}
			{item.outwardRequest ? (
				<OutwardRequestCard
					card={item.outwardRequest}
					conversationId={item.conversationId}
					openLinked={
						item.outwardRequest.owner
							? () => onOpenConversation(item.outwardRequest?.owner?.visitConversationId ?? item.conversationId)
							: undefined
					}
				/>
			) : null}
			{item.source !== "conversation" && item.state !== "waiting_user" && item.failureReason ? (
				<ItemFailureNotice reason={item.failureReason} />
			) : null}
			{isReadingTask(item) && (item.resultDisplay as string | undefined) !== "message" ? (
				<TaskReading item={item} />
			) : item.source === "visit" && item.result ? (
				<MessageRun as="div" self={false}>
					<StaticMessageBubble self={false} scope={scope} id={`${item.id}-result`}>
						<MessageContent body={item.result} />
					</StaticMessageBubble>
				</MessageRun>
			) : null}
			{item.files?.length ? <TaskOutputFiles paths={item.files} /> : null}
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
