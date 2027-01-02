import type { Conversation, Member } from "@yonder/protocol";
import { Button, Spinner } from "@yonder/ui-components";
import type { CachedMessage } from "@yonder/ui-data";
import { useDismiss } from "@yonder/ui-shell";
import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Fragment, type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { ComposerQuoteContext } from "../app/composer-quote.tsx";
import { focusOrigin } from "../app/focus-return.ts";
import { recordDetailTarget } from "../app/use-frame-back.ts";
import { ConversationMessages } from "./conversation-messages.tsx";
import type { FocusedChat } from "./item-focus.ts";
import { itemUpdates } from "./item-updates.ts";
import { messagePreview } from "./message-preview.ts";
import { TaskBubble } from "./static-message-bubble.tsx";
import { RelatedActivity, TaskChatHeader, TaskOutputFiles, useItemControls } from "./task-detail.tsx";
import { TaskProgress } from "./task-progress.tsx";
import "./item-focus-motion.css";
import { useFocusBackdrop } from "./use-focus-backdrop.ts";
import { useMessageScroll } from "./use-message-scroll.ts";

function mainChatQuery(search: string) {
	const query = new URLSearchParams(search);
	query.delete("activity");
	query.delete("focus");
	query.delete("overview");
	return query.toString();
}

export function useFocusBack(active: boolean) {
	const location = useLocation();
	const navigate = useNavigate();
	const back = () => {
		if (focusOrigin(location) || typeof location.state?.fromRecord === "string") return navigate(-1);
		navigate({ search: mainChatQuery(location.search), hash: location.hash }, { replace: true, state: location.state });
	};
	useDismiss(active, back, 4);
	return back;
}

export function FocusedMessages({
	focus,
	conversation,
	person,
	bot,
	contacts,
	optionHistory,
	onChooseOption,
	disconnected,
}: {
	focus: FocusedChat;
	conversation: Conversation;
	person: Member | undefined;
	bot: Member | undefined;
	contacts: readonly Member[] | undefined;
	optionHistory?: CachedMessage[] | undefined;
	onChooseOption?: ((body: string, id: string) => void) | undefined;
	disconnected: boolean;
}) {
	const { t } = useTranslation();
	const location = useLocation();
	const navigate = useNavigate();
	const query = new URLSearchParams(location.search);
	const fromActivity = query.get("activity") === "items";
	const change = (messageId?: string, quote?: { keyboard: boolean; excerpt: string | undefined }) => {
		navigate(
			{ pathname: location.pathname, search: mainChatQuery(location.search), hash: location.hash },
			{ replace: !quote, state: messageId ? { statusMessageId: messageId, ...quote } : null },
		);
	};
	const backdrop = useFocusBackdrop(() => change());
	const sections = focusSections(focus.messages, fromActivity ? undefined : focus.context);
	const item =
		!focus.failed &&
		focus.item?.id === focus.id &&
		conversation.kind === "direct" &&
		!conversation.visit &&
		conversation.members.some((member) => member.kind === "bot" && member.memberId === focus.item?.botMemberId)
			? focus.item
			: undefined;
	const overview = Boolean(item?.executions && item.executions.length > 1 && query.get("overview") === focus.id);
	const record = recordDetailTarget(location.state);
	const { actionMenu, actionError } = useItemControls(
		overview ? undefined : item,
		disconnected,
		false,
		record
			? () => (record.alreadyOpen ? navigate(-1) : navigate(record.to, { replace: true, state: record.state }))
			: undefined,
	);
	const showProgress = item && (!item.relatedMessages?.length || focus.messages.length > 0 || focus.legacyNotice);
	const hasContent = Boolean(
		focus.messages.length ||
			item?.files?.length ||
			(showProgress &&
				(item.result ||
					item.progressMarkdown ||
					item.waitingReason ||
					item.latestSummary ||
					item.activity?.currentLabel ||
					item.failureReason ||
					itemUpdates(item).length)),
	);
	const result = item?.state === "completed" && item.result?.trim();
	const standalone = result && !focus.messages.some((message) => message.body?.trim() === result);
	// A standalone report opens at its first line. Live chats follow new messages.
	const { bottom } = useMessageScroll(
		focus.id,
		standalone ? undefined : focus.messages,
		undefined,
		person?.id,
		false,
		1,
	);
	const renderMessages = (items: CachedMessage[]) => (
		<ConversationMessages
			items={items}
			optionHistory={optionHistory}
			onChooseOption={onChooseOption}
			conversation={conversation}
			person={person}
			bot={bot}
			contacts={contacts}
			hasFullHistory
			disconnected={disconnected}
			retrying
			onRetry={() => {}}
			onResend={undefined}
			onShowInChat={(id) => change(id)}
			onJumpToQuote={(id, keyboard, _button, excerpt) => {
				if (items.some((m) => m.conversationId === conversation.id && (m.replyTo?.id === id || m.replyToId === id)))
					change(id, { keyboard, excerpt });
			}}
		/>
	);
	return (
		<section
			data-item-focus
			role="dialog"
			aria-label={t("tasks.relatedMessages")}
			className="@container absolute inset-x-0 bottom-0 z-[1] flex min-h-0 flex-col bg-[var(--color-bg-base)]"
			style={{
				top: "var(--frame-header-height, var(--titlebar-height))",
				paddingBottom: "calc(var(--native-dock-height, 0px) + var(--floating-status-height, 0px))",
			}}
		>
			{item && (
				<TaskChatHeader
					item={item}
					action={
						<>
							{!focus.anchor && !conversation.closedReason && (
								<Button className="shrink-0" variant="link" size="sm" onClick={() => change()}>
									{t("tasks.returnToChat")}
								</Button>
							)}
							{actionMenu}
						</>
					}
				/>
			)}
			<div
				data-focus-space
				{...(!fromActivity && backdrop)}
				className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [overflow-anchor:none] px-[var(--spacing-4)] py-[var(--spacing-4)] sm:px-[var(--spacing-8)]"
			>
				{focus.failed || (focus.item && !item) ? (
					<div className="m-auto">
						<Button variant="link" onClick={focus.retry}>
							{t("app.retry")}
						</Button>
					</div>
				) : !item ? (
					<div className="m-auto">
						<Spinner size="sm" label={t("chat.loadingHistory")} />
					</div>
				) : (
					<div data-focus-space className="mx-auto flex w-full max-w-[840px] shrink-0 flex-col gap-[var(--spacing-4)]">
						<ComposerQuoteContext value={null}>
							{sections.map((part) =>
								part.kind === "earlier" ? (
									<button
										type="button"
										key="earlier"
										className="mx-auto min-h-9 text-caption text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
										disabled={!focus.context?.loadEarlier || focus.context.loading}
										onClick={focus.context?.loadEarlier}
									>
										{t(focus.context?.loading ? "chat.loadingHistory" : "memory.loadEarlierContext")}
									</button>
								) : part.kind === "related" ? (
									<Fragment key={part.key}>{renderMessages(part.messages)}</Fragment>
								) : (
									<OtherMessages
										key={part.key}
										messages={part.messages}
										leading={part.leading}
										self={person?.id}
										renderMessages={renderMessages}
									/>
								),
							)}
						</ComposerQuoteContext>
						{actionError}
						{showProgress && <TaskProgress key={`progress:${item.id}`} item={item} messages={focus.messages} />}
						{item.files?.length ? (
							<TaskBubble>
								<TaskOutputFiles paths={item.files} />
							</TaskBubble>
						) : null}
						{item.source === "subtask" && (item.executions || item.groupId) ? (
							<RelatedActivity key={`related:${item.id}`} item={item} overview={overview} hasContent={hasContent} />
						) : null}
						{!hasContent && (
							<p className="text-center text-caption text-[var(--color-text-secondary)]">
								{t("tasks.noRelatedMessages")}
							</p>
						)}
						<div ref={bottom} className="-mt-[var(--spacing-4)] h-px shrink-0" />
					</div>
				)}
			</div>
		</section>
	);
}

type Section =
	| { kind: "earlier" }
	| { kind: "related" | "other"; key: string; messages: CachedMessage[]; leading: boolean };

// Keep the original selection (and reply anchor) immutable. Older linked messages can
// precede the first downloaded page of the main chat, so the gap belongs at that boundary.
export function focusSections(related: CachedMessage[], context: FocusedChat["context"]) {
	const rows = new Map(related.map((m) => [m.id, m]));
	const selected = new Set(rows.keys());
	for (const message of context?.messages ?? []) if (!rows.has(message.id)) rows.set(message.id, message);
	const sections: Section[] = [];
	let previous = "";
	const first = context?.messages[0]?.id;
	if (!first && context?.hasEarlier && (context.loadEarlier || context.loading)) sections.push({ kind: "earlier" });
	for (const message of [...rows.values()].sort(
		(a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id),
	)) {
		if (message.id === first && context?.hasEarlier && (context.loadEarlier || context.loading))
			sections.push({ kind: "earlier" });
		const kind = selected.has(message.id) ? "related" : "other";
		const last = sections.at(-1);
		if (last?.kind === kind) last.messages.push(message);
		else
			sections.push({
				kind,
				key: kind === "related" ? `related:${message.id}` : `other:${previous}`,
				leading: !previous,
				messages: [message],
			});
		if (kind === "related") previous = message.id;
	}
	return sections;
}

const batch = 12;
function OtherMessages({
	messages,
	leading,
	self,
	renderMessages,
}: {
	messages: CachedMessage[];
	leading: boolean;
	self: string | undefined;
	renderMessages: (messages: CachedMessage[]) => ReactNode;
}) {
	const { t } = useTranslation();
	const id = useId();
	const reduce = useReducedMotion();
	const [limit, setLimit] = useState(0);
	const open = limit > 0;
	const shown = open && leading ? messages.slice(-limit) : messages.slice(0, limit);
	// Revealing a group at the lower edge would otherwise animate entirely below
	// the fold. Return to that same control if the reader collapses it while pinned.
	const origin = useRef(0);
	const travel = useRef<{ scroll: HTMLElement; from: number; delta: number; closing: boolean } | null>(null);
	const toggle = (button: HTMLButtonElement) => {
		const scroll = button.closest<HTMLElement>(".overflow-y-auto");
		const group = button.parentElement;
		travel.current = null;
		if (scroll && group) {
			const top = group.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
			if (!open) origin.current = top;
			const delta = open
				? top - origin.current
				: top + button.offsetHeight > scroll.clientHeight * 0.65
					? top - scroll.clientHeight / 3
					: 0;
			if (delta) travel.current = { scroll, from: scroll.scrollTop, delta, closing: open };
		}
		setLimit(open ? 0 : batch);
	};
	const sample = messages.length > 1 ? [messages[0], messages.at(-1)] : messages;
	const more = limit < messages.length && (
		<button
			type="button"
			className="mx-auto min-h-9 cursor-pointer text-caption text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
			onClick={() => setLimit(limit + batch)}
		>
			{t("tasks.activityMore")}
		</button>
	);
	return (
		<div data-focus-context className="relative min-w-0">
			<button
				type="button"
				aria-controls={id}
				aria-expanded={open}
				onClick={(event) => toggle(event.currentTarget)}
				className="group sticky top-0 z-[1] grid min-h-16 w-full cursor-pointer place-items-center rounded-[var(--radius-card)]"
			>
				{!open && (
					<span
						aria-hidden
						className="pointer-events-none absolute inset-0 flex select-none flex-col justify-center gap-1 overflow-hidden opacity-30 blur-[5px]"
					>
						{sample.map(
							(m) =>
								m && (
									<span
										key={m.id}
										className={`message-bubble max-w-[64%]! truncate py-1! text-body ${m.senderId === self ? "message-bubble-outgoing self-end" : "message-bubble-incoming self-start"}`}
									>
										{(m.body &&
											messagePreview(m.body)
												.replace(/\b(?:att|attachment)_[a-zA-Z0-9_-]+/gu, "")
												.trim()
												.slice(0, 80)) ||
											m.attachments[0]?.name ||
											(m.voice ? t("chat.voiceMessage") : m.meeting?.title)}
									</span>
								),
						)}
					</span>
				)}
				<span className="relative inline-flex items-center gap-1 rounded-full bg-[var(--color-bg-surface)] px-3 py-1.5 text-caption text-[var(--color-text-tertiary)] group-hover:text-[var(--color-text-primary)]">
					{open ? t("tasks.collapseMessages") : t("tasks.expandMessages", { count: messages.length })}
					<ChevronDown
						size={14}
						aria-hidden
						className="motion-safe:transition-transform group-aria-expanded:rotate-180"
					/>
				</span>
			</button>
			<div id={id} inert={!open}>
				<AnimatePresence initial={false}>
					{open && (
						<motion.div
							onUpdate={({ opacity }) => {
								const movement = travel.current;
								if (!movement || typeof opacity !== "number") return;
								const { scroll, from, delta, closing } = movement;
								scroll.scrollTop = from + delta * (closing ? 1 - opacity : opacity);
							}}
							onAnimationComplete={() => {
								travel.current = null;
							}}
							initial={{ height: 0, opacity: 0, filter: "blur(4px)" }}
							animate={{ height: "auto", opacity: 1, filter: "blur(0px)" }}
							exit={{ height: 0, opacity: 0, filter: "blur(4px)" }}
							transition={{ duration: reduce ? 0 : 0.25, ease: [0.22, 0.8, 0.24, 1] }}
							className="overflow-clip"
						>
							<div data-focus-space className="flex min-w-0 flex-col gap-[var(--spacing-4)] pb-[var(--spacing-4)]">
								{leading && more}
								{renderMessages(shown)}
								{!leading && more}
							</div>
						</motion.div>
					)}
				</AnimatePresence>
			</div>
		</div>
	);
}
