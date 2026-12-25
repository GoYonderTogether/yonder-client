import { MessageRun } from "@yonder/chat-presentation";
import type { ItemStep } from "@yonder/protocol";
import { Button, Checkbox, TaskGlyph } from "@yonder/ui-components";
import {
	ApiError,
	useConversations,
	useItem,
	useItemSession,
	useMessages,
	usePerson,
	useSendMessage,
} from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, ChevronRight, FileText, Send } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { itemUnavailable } from "./item-access.ts";
import { itemFailure, itemTrailingKey } from "./items-format.ts";
import { memoryFileRoute, useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import { pathLastSegment } from "./memory/memory-view.ts";
import { MessageContent } from "./message-content.tsx";
import { useInitialBottomScroll } from "./progress-timeline.tsx";
import { StaticMessageBubble } from "./static-message-bubble.tsx";
import { FullTaskLink } from "./task-open-link.tsx";
import { isReadingTask, TaskReading } from "./task-reading.tsx";

export function useOpenTaskDetail() {
	const side = useOptionalSidePanel();
	return (id: string, title: string): boolean => {
		if (!side) return false;
		side.open({
			key: `task:${id}`,
			title,
			icon: <TaskGlyph size={ICON_SIZE.sm} aria-hidden="true" />,
			content: <TaskDetail id={id} />,
		});
		return true;
	};
}

export function TaskOutputFiles({ paths }: { paths: readonly string[] }) {
	const open = useOpenMemoryFile();
	return paths.length ? (
		<ul className="flex flex-col gap-[var(--spacing-2)]">
			{[...new Set(paths)].map((path) => (
				<li key={path}>
					<Link
						to={memoryFileRoute(path)}
						className="inline-flex max-w-full items-center gap-[var(--spacing-2)] text-[var(--color-accent-text)] underline-offset-2 hover:underline"
						onClick={(event) => {
							if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
							event.preventDefault();
							open(path);
						}}
					>
						<FileText size={16} aria-hidden="true" className="shrink-0" />
						<span className="truncate">{pathLastSegment(path)}</span>
					</Link>
				</li>
			))}
		</ul>
	) : null;
}

function stepLabel(step: ItemStep) {
	const detail = step.detail;
	const tool = detail && typeof detail.tool === "string" ? detail.tool : null;
	const label = detail && typeof detail.label === "string" ? detail.label : null;
	return label || tool || step.kind;
}

function TaskDetail({ id }: { id: string }) {
	const { t, i18n } = useTranslation();
	const query = useItem(id);
	const item = itemUnavailable(query.error) ? undefined : query.data;
	const session = useItemSession(id, Boolean(item));
	const sessionConvId = itemUnavailable(session.error) ? null : (session.data?.conversation?.id ?? null);
	const messagesQuery = useMessages(sessionConvId, Boolean(sessionConvId));
	const person = usePerson();
	const conversations = useConversations();
	const primaryId = useMemo(
		() => conversations.data?.items.find((conversation) => conversation.isPrimary)?.id ?? null,
		[conversations.data],
	);
	const sendToSession = useSendMessage(sessionConvId, person?.id);
	const sendToPrimary = useSendMessage(primaryId, person?.id);
	const [stepsOpen, setStepsOpen] = useState(false);
	const [draft, setDraft] = useState("");
	const [syncToMain, setSyncToMain] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const streamRef = useRef<HTMLDivElement>(null);
	useInitialBottomScroll(rootRef, item?.id, id);

	const sessionMessages = useMemo(
		() =>
			(messagesQuery.data?.pages ?? [])
				.flatMap((page) => page.items)
				.filter((message) => !message.recalled && (message.body?.trim() || message.attachments.length))
				.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
		[messagesQuery.data],
	);
	const lastCount = sessionMessages.length;
	useEffect(() => {
		if (lastCount > 0 && streamRef.current) {
			streamRef.current.scrollTop = streamRef.current.scrollHeight;
		}
	}, [lastCount]);

	if (!item)
		return (
			<div className="p-[var(--spacing-4)] text-[var(--color-text-secondary)]" role="status">
				{t(
					query.error instanceof ApiError && query.error.code === "not_found"
						? "tasks.itemNotFound"
						: query.isError
							? "app.loadFailed"
							: "app.loading",
				)}
				{query.isError ? (
					<Button variant="link" onClick={() => void query.refetch()}>
						{t("app.retry")}
					</Button>
				) : null}
			</div>
		);

	const reading = isReadingTask(item);
	const state = reading && item.endedAt ? null : itemTrailingKey(item);
	const start = new Date(item.startedAt);
	const started =
		!reading && Number.isFinite(start.valueOf())
			? new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" }).format(start)
			: null;
	const showInstruction =
		!reading &&
		item.source !== "conversation" &&
		Boolean(item.instruction?.trim()) &&
		!sessionMessages.some((message) => message.body?.trim() === item.instruction?.trim());
	const resultText = !reading ? item.result?.trim() : null;
	const canSend = Boolean(sessionConvId && person?.id && draft.trim());

	async function submitFollowUp() {
		const body = draft.trim();
		if (!body || !sessionConvId || !person?.id) return;
		setDraft("");
		await sendToSession.enqueue({
			type: "text",
			body,
			clientNonce: `topic:${id}:${crypto.randomUUID().slice(0, 8)}`,
		});
		if (syncToMain && primaryId && primaryId !== sessionConvId) {
			void sendToPrimary.enqueue({
				type: "text",
				body,
				clientNonce: `topic-sync:${id}:${crypto.randomUUID().slice(0, 8)}`,
			});
		}
	}

	return (
		<div ref={rootRef} data-task-pane-reader className="flex h-full min-h-0 flex-col overflow-hidden">
			<div className="flex shrink-0 flex-col gap-[var(--spacing-2)] border-b border-[var(--color-border-subtle)] bg-[var(--color-bg-chrome)] p-[var(--spacing-3)]">
				<div className="flex items-center gap-[var(--spacing-2)] empty:hidden">
					{state || started ? (
						<p className="flex flex-1 flex-wrap gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
							{state ? <span>{t(state)}</span> : null}
							{started ? <time dateTime={item.startedAt}>{t("tasks.itemStartedAt", { at: started })}</time> : null}
						</p>
					) : null}
					<FullTaskLink id={id} />
				</div>
				{item.files?.length ? <TaskOutputFiles paths={item.files} /> : null}
				{item.steps.length > 0 ? (
					<div className="flex flex-col gap-[var(--spacing-2)]">
						<button
							type="button"
							data-task-steps-toggle
							aria-expanded={stepsOpen}
							className="flex items-center gap-[var(--spacing-1)] rounded-[var(--radius-control-sm)] px-[var(--spacing-2)] py-[var(--spacing-1)] text-start text-caption text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle-hover)]"
							onClick={() => setStepsOpen((open) => !open)}
						>
							<span className="flex-1 truncate">
								{stepsOpen ? t("tasks.topicHideSteps") : t("tasks.topicStepsToggle", { count: item.steps.length })}
							</span>
							{stepsOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
						</button>
						{stepsOpen ? (
							<ol
								data-task-steps-list
								className="flex max-h-48 flex-col gap-[var(--spacing-1)] overflow-y-auto rounded-[var(--radius-control)] bg-[var(--color-bg-surface)] p-[var(--spacing-2)] text-caption"
							>
								{item.steps.map((step) => (
									<li
										key={`${step.at}-${step.kind}-${stepLabel(step)}`}
										className="flex items-center justify-between gap-[var(--spacing-2)] text-[var(--color-text-secondary)]"
									>
										<span className="min-w-0 flex-1 truncate">{stepLabel(step)}</span>
										<time className="shrink-0 text-micro text-[var(--color-text-tertiary)]" dateTime={step.at}>
											{new Intl.DateTimeFormat(i18n.resolvedLanguage, {
												hour: "2-digit",
												minute: "2-digit",
											}).format(new Date(step.at))}
										</time>
									</li>
								))}
							</ol>
						) : null}
					</div>
				) : null}
			</div>

			<div
				ref={streamRef}
				data-task-topic-stream
				className="flex min-h-0 flex-1 flex-col gap-[var(--spacing-3)] overflow-y-auto p-[var(--spacing-4)]"
			>
				{showInstruction && item.instruction ? (
					<div className="flex flex-col gap-[var(--spacing-1)]" data-task-origin-main>
						<span className="self-end rounded-[var(--radius-xs)] bg-[var(--color-accent-subtle)] px-[var(--spacing-1)] text-micro text-[var(--color-accent-text)]">
							{t("tasks.topicFromMain")}
						</span>
						<MessageRun as="div" self>
							<StaticMessageBubble self scope={sessionConvId ?? id} id={`${id}-origin`}>
								<MessageContent body={item.instruction} />
							</StaticMessageBubble>
						</MessageRun>
					</div>
				) : null}

				{reading ? (
					<TaskReading key={item.id} item={item} />
				) : resultText ? (
					<div className="flex flex-col gap-[var(--spacing-1)]">
						<span className="self-start text-micro text-[var(--color-text-tertiary)]">
							{t("tasks.topicResultSummary")}
						</span>
						<MessageRun as="div" self={false}>
							<StaticMessageBubble self={false} scope={sessionConvId ?? id} id={`${id}-result`}>
								<MessageContent body={resultText} />
							</StaticMessageBubble>
						</MessageRun>
					</div>
				) : null}

				{item.failureReason && item.state !== "waiting_user" ? (
					<p role="note" className="text-caption text-[var(--color-danger)]">
						{itemFailure(item.failureReason, i18n.resolvedLanguage ?? i18n.language).text}
					</p>
				) : null}

				{sessionMessages.map((message) => {
					const self = message.senderId === person?.id;
					const fromMain = Boolean(message.clientNonce?.startsWith("main-sync:"));
					return (
						<div key={message.id} className="flex flex-col gap-[var(--spacing-1)]" data-task-session-msg={message.id}>
							{fromMain ? (
								<span
									className={`${self ? "self-end" : "self-start"} rounded-[var(--radius-xs)] bg-[var(--color-accent-subtle)] px-[var(--spacing-1)] text-micro text-[var(--color-accent-text)]`}
								>
									{t("tasks.topicFromMain")}
								</span>
							) : null}
							<MessageRun as="div" self={self}>
								<StaticMessageBubble self={self} scope={sessionConvId ?? id} id={message.id}>
									{message.body ? <MessageContent body={message.body} /> : null}
								</StaticMessageBubble>
							</MessageRun>
						</div>
					);
				})}

				{!showInstruction && !resultText && !reading && !item.failureReason && sessionMessages.length === 0 ? (
					<p className="text-center text-caption text-[var(--color-text-tertiary)]">{t("tasks.topicEmptyMessages")}</p>
				) : null}
			</div>

			{sessionConvId ? (
				<div className="flex shrink-0 flex-col gap-[var(--spacing-2)] border-t border-[var(--color-border-subtle)] bg-[var(--color-bg-base)] p-[var(--spacing-3)]">
					<form
						className="flex items-center gap-[var(--spacing-2)]"
						onSubmit={(event) => {
							event.preventDefault();
							void submitFollowUp();
						}}
					>
						<input
							data-task-topic-input
							value={draft}
							onChange={(event) => setDraft(event.target.value)}
							placeholder={t("tasks.topicReplyPlaceholder", { title: item.title })}
							aria-label={t("tasks.topicReplyPlaceholder", { title: item.title })}
							className="h-[var(--control-md)] min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--color-border-default)] bg-[var(--color-bg-chrome)] px-[var(--spacing-3)] text-body text-[var(--color-text-primary)] focus:bg-[var(--color-bg-base)] focus:outline-2 focus:outline-[var(--color-accent)]"
						/>
						<Button size="sm" type="submit" disabled={!canSend}>
							<Send size={14} aria-hidden="true" />
							<span>{t("tasks.topicSend")}</span>
						</Button>
					</form>
					{primaryId && primaryId !== sessionConvId ? (
						<div className="text-caption text-[var(--color-text-secondary)]">
							<Checkbox checked={syncToMain} onChange={(event) => setSyncToMain(event.target.checked)}>
								{t("tasks.topicSyncToMain")}
							</Checkbox>
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}
