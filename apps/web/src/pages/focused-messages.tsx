import type { Conversation, Member } from "@yonder/protocol";
import { Button, Spinner } from "@yonder/ui-components";
import type { CachedMessage } from "@yonder/ui-data";
import { useShellChrome } from "@yonder/ui-shell";
import { ChevronDown, ListChecks, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Fragment, type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { ComposerQuoteContext } from "../app/composer-quote.tsx";
import { ConversationMessages } from "./conversation-messages.tsx";
import type { FocusedChat } from "./item-focus.ts";
import { itemLatestSummary } from "./item-updates.ts";
import { MessageContent } from "./message-content.tsx";
import { messagePreview } from "./message-preview.ts";
import { isReadingTask } from "./task-reading.tsx";
import { useFocusBackdrop } from "./use-focus-backdrop.ts";
import { useMessageScroll } from "./use-message-scroll.ts";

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
	const { t, i18n } = useTranslation();
	const location = useLocation();
	const navigate = useNavigate();
	const query = new URLSearchParams(location.search);
	const { mode } = useShellChrome();
	const panel = query.get("activity") === "items";
	const change = (
		progress: boolean,
		messageId?: string,
		quote?: { keyboard: boolean; excerpt: string | undefined },
	) => {
		if (progress) query.set("activity", "items");
		else {
			query.delete("activity");
			query.delete("focus");
		}
		navigate(
			{ pathname: location.pathname, search: query.toString(), hash: location.hash },
			{
				replace: !quote,
				state: progress ? location.state : messageId ? { statusMessageId: messageId, ...quote } : null,
			},
		);
	};
	const backdrop = useFocusBackdrop(() => change(false));
	const sections = focusSections(focus.messages, focus.context);
	const item = focus.item;
	const result =
		item &&
		!focus.failed &&
		item.id === focus.id &&
		!item.relatedMessages?.length &&
		isReadingTask(item) &&
		item.state === "completed" &&
		conversation.kind === "direct" &&
		!conversation.visit &&
		!conversation.closedReason &&
		conversation.members.some((member) => member.kind === "bot" && member.memberId === item.botMemberId) &&
		!itemLatestSummary(item, i18n.resolvedLanguage ?? i18n.language)
			? item.result?.trim()
			: null;
	// Local history may add just the original question, or an actual reply with the same result.
	const showTitle = result && panel && mode === "wide" && !focus.messages.length;
	const showResult =
		!showTitle && result && result !== item?.title.trim() && !focus.messages.some((m) => m.body?.trim() === result);
	// Open a standalone report at the top, even if local history contains the question.
	const { bottom } = useMessageScroll(
		focus.id,
		showResult ? undefined : focus.messages,
		undefined,
		person?.id,
		false,
		1,
	);
	const renderMessages = (items: CachedMessage[]) => (
		<ConversationMessages
			items={items}
			focusedItemId={focus.id}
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
			onShowInChat={(id) => change(false, id)}
			onJumpToQuote={(id, keyboard, _button, excerpt) => {
				if (items.some((m) => m.conversationId === conversation.id && (m.replyTo?.id === id || m.replyToId === id)))
					change(false, id, { keyboard, excerpt });
			}}
		/>
	);
	return (
		<section
			data-item-focus
			role="dialog"
			aria-label={t("tasks.relatedMessages")}
			className="@container absolute inset-0 z-[1] flex min-h-0 flex-col bg-[color-mix(in_srgb,var(--color-bg-base)_82%,transparent)] backdrop-blur-[24px]"
			style={{
				paddingTop: "var(--frame-header-height, 64px)",
				paddingBottom: "calc(var(--native-dock-height, 0px) + var(--floating-status-height, 0px))",
			}}
		>
			<div
				key={showResult ? focus.id : undefined}
				data-focus-space
				{...backdrop}
				style={
					showResult
						? {
								maskImage: "linear-gradient(to bottom, black calc(100% - var(--spacing-6)), transparent)",
								paddingBottom: "var(--spacing-8)",
							}
						: undefined
				}
				className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [overflow-anchor:none] px-[var(--spacing-4)] py-[var(--spacing-4)] sm:px-[var(--spacing-8)]"
			>
				{focus.failed ? (
					<div className="m-auto">
						<Button variant="link" onClick={focus.retry}>
							{t("app.retry")}
						</Button>
					</div>
				) : !focus.item ? (
					<div className="m-auto">
						<Spinner size="sm" label={t("chat.loadingHistory")} />
					</div>
				) : !focus.messages.length && !showResult ? (
					<p className="m-auto text-center text-caption text-[var(--color-text-secondary)]">
						{showTitle ? item?.title : t("tasks.noRelatedMessages")}
					</p>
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
						{showResult && <MessageContent body={result} />}
						<div ref={bottom} className="-mt-[var(--spacing-4)] h-px shrink-0" />
					</div>
				)}
			</div>
			{!panel && (
				<div className="mx-auto mb-[var(--spacing-2)] flex max-w-[90%] shrink-0 items-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-caption text-[var(--color-text-secondary)]">
					<button
						type="button"
						className="flex min-h-[var(--control-sm)] min-w-0 cursor-pointer items-center gap-[var(--spacing-2)] ps-[var(--spacing-3)] hover:text-[var(--color-text-primary)]"
						aria-label={t("tasks.viewProgress")}
						title={t("tasks.viewProgress")}
						onClick={() => change(true)}
					>
						<ListChecks size={16} className="shrink-0" aria-hidden />
						<span className="truncate">
							{focus.item?.briefTitle?.trim() || focus.item?.title || t("tasks.viewProgress")}
						</span>
					</button>
					<button
						type="button"
						className="grid size-[var(--control-sm)] shrink-0 cursor-pointer place-items-center hover:text-[var(--color-text-primary)]"
						aria-label={t("tasks.returnToChat")}
						title={t("tasks.returnToChat")}
						onClick={() => change(false)}
					>
						<X size={16} aria-hidden />
					</button>
				</div>
			)}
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
						className="pointer-events-none absolute inset-0 flex select-none flex-col justify-center gap-1 overflow-hidden opacity-65 blur-[4px]"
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
				<span className="relative inline-flex items-center gap-1 rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 py-1.5 text-caption text-[var(--color-text-secondary)] group-hover:text-[var(--color-text-primary)]">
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
