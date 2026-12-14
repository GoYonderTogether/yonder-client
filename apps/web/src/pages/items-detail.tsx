import { MessageRun, SystemNotice } from "@yonder/chat-presentation";
import type { ItemDetail } from "@yonder/protocol";
import { Button, EmptyState, IconButton, Menu, type MenuItem, TaskGlyph } from "@yonder/ui-components";
import { ApiError, useItem, useItemActions, type useItemSession } from "@yonder/ui-data";
import { PageFrame } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { CircleCheck, CircleX, Clock3, Ellipsis } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ItemMeetingCard } from "./item-meeting-card.tsx";
import { ItemModelDialog, ItemModelSummary } from "./item-model-dialog.tsx";
import { ItemSessionTitle } from "./item-session-title.tsx";
import { itemActions, itemFailure, itemGroup, itemTimeLabel, itemTrailingKey, localDay } from "./items-format.ts";
import { MessageContent } from "./message-content.tsx";
import { ConversationPage } from "./messages-page.tsx";
import { OutwardRequestCard } from "./outward-request-card.tsx";
import { StaticMessageBubble } from "./static-message-bubble.tsx";
import { TaskOutputFiles } from "./task-detail.tsx";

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
	const actions = useItemActions();
	const [modelOpen, setModelOpen] = useState(false);
	const item = query.data;
	const locale = i18n.resolvedLanguage ?? i18n.language;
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

	const canRename = Boolean(session.data) && (item.source === "meeting" || item.source === "conversation");
	const timing = <ItemTiming item={item} locale={locale} t={t} />;
	const title = (
		<div className="flex min-w-0 flex-col gap-[calc(var(--spacing-1)/2)]">
			<ItemSessionTitle key={item.id} id={item.id} title={item.title} canRename={canRename && !disconnected} />
			{timing}
		</div>
	);
	const allowed = itemActions(item);
	const subtaskAction = item.pausable ? (item.state === "paused" ? "resume" : "pause") : undefined;
	const busy = disconnected || actions.cancel.isPending || actions.subtask.isPending;
	const options: MenuItem[] = [];
	if (session.data)
		options.push({ id: "model", label: t("models.taskModel"), trailing: <ItemModelSummary itemId={item.id} /> });
	if (subtaskAction)
		options.push({
			id: "subtask",
			label: t(subtaskAction === "pause" ? "tasks.itemPause" : "tasks.itemResume"),
			disabled: busy,
		});
	if (allowed.cancel) options.push({ id: "cancel", label: t("tasks.itemCancel"), tone: "danger", disabled: busy });
	const menu = options.length ? (
		<Menu
			label={t("tasks.itemActions")}
			items={options}
			trigger={(props) => (
				<IconButton {...props} size="sm" aria-label={t("tasks.itemActions")}>
					<Ellipsis size={ICON_SIZE.lg} strokeWidth={ICON_STROKE.normal} aria-hidden />
				</IconButton>
			)}
			onSelect={(id) => {
				if (id === "model") setModelOpen(true);
				else if (id === "subtask" && subtaskAction) {
					actions.cancel.reset();
					actions.subtask.mutate({ id: item.id, action: subtaskAction });
				} else if (id === "cancel") {
					actions.subtask.reset();
					actions.cancel.mutate(item.id);
				}
			}}
		/>
	) : null;
	const action = (
		<>
			{menu}
			{modelOpen ? <ItemModelDialog item={item} onClose={() => setModelOpen(false)} /> : null}
		</>
	);
	const failed = [actions.cancel, actions.subtask].find((action) => action.isError);
	const actionError =
		failed === actions.cancel
			? "tasks.itemCancelFailed"
			: failed && (actions.subtask.variables?.action === "resume" ? "tasks.itemResumeFailed" : "tasks.itemPauseFailed");
	const reason = failed?.error;
	const waiting = item.state === "waiting_user";
	const handIn =
		item.source === "conversation" && item.resultDisplay === "standalone" && (waiting || item.state === "completed")
			? item.result?.trim() || (waiting && item.waitingReason?.trim())
			: null;
	const hasSeed =
		Boolean(item.files?.length) ||
		(item.source !== "conversation" &&
			(item.source === "meeting" || item.instruction || item.outwardRequest || item.failureReason || item.result));
	const conversationFailure = item.source === "conversation" && item.state === "failed" && item.failureReason;
	const intro =
		hasSeed || handIn || actionError || conversationFailure ? (
			<>
				{actionError ? (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{t(actionError)}
						{reason instanceof ApiError ? ` ${t(reason.messageKey)}` : null}
					</p>
				) : null}
				{handIn ? (
					<section className="flex min-w-0 flex-col gap-[var(--spacing-2)] [overflow-wrap:anywhere]">
						<h2 className="text-caption font-medium text-[var(--color-text-secondary)]">
							{t(waiting ? "tasks.needsYou" : "tasks.itemResult")}
						</h2>
						<MessageContent body={handIn} />
					</section>
				) : null}
				{hasSeed ? (
					<ItemIntroduction scope={session.data?.conversation.id} item={item} onOpenConversation={onOpenConversation} />
				) : null}
				{conversationFailure ? <ItemFailureNotice reason={conversationFailure} /> : null}
			</>
		) : null;
	const conversation = session.data?.conversation;

	return conversation ? (
		<ConversationPage
			key={conversation.id}
			conversationId={conversation.id}
			disconnected={disconnected}
			readActive={readActive}
			item={{ conversation, title, action, intro }}
		/>
	) : (
		<PageFrame title={title} titleAlign="start" action={action}>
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
	const word = itemTrailingKey(item);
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
			) : item.source !== "conversation" && item.instruction ? (
				<MessageRun as="div" self>
					<StaticMessageBubble self scope={scope} id={`${item.id}-instruction`}>
						<MessageContent body={item.instruction} />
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
			{item.source !== "conversation" && item.failureReason ? <ItemFailureNotice reason={item.failureReason} /> : null}
			{item.source !== "meeting" && item.source !== "conversation" && item.result ? (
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
