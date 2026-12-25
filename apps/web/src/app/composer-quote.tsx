import type { Message } from "@yonder/protocol";
import { IconButton, RecordingGlyph } from "@yonder/ui-components";
import { X } from "lucide-react";
import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";

type ReplyTo = NonNullable<Message["replyTo"]>;
export type DraftQuote = {
	replyTo: ReplyTo;
	senderName: string;
	excerpt?: string;
	local?: boolean;
	direct?: boolean;
	topic?: { id: string; title: string };
};

export type ReadingQuote = { label: string; text: string; href?: string };
export function readingBody(quote: ReadingQuote | undefined, body: string) {
	if (quote?.href) return `> ${quote.text.replaceAll("\n", "\n> ")}\n[${quote.label}](${quote.href})\n\n${body}`;
	return quote ? `【${quote.label}】${quote.text}\n${body}` : body;
}
export function sameReadingQuote(a?: ReadingQuote, b?: ReadingQuote) {
	return a?.label === b?.label && a?.text === b?.text && a?.href === b?.href;
}

export const ComposerQuoteContext = createContext<{
	readingQuote?: ReadingQuote | undefined;
	cancelReadingQuote?: (() => void) | undefined;
	recording?: { id: string; dismiss: () => void } | undefined;
	conversationId: string | undefined;
	quote: DraftQuote | undefined;
	setQuote: (quote?: DraftQuote) => void;
	focusEditor?: () => void;
} | null>(null);

// Only a message id crosses the API. A narrower selection travels as an ordinary Markdown quote.
type Reference = { replyToId?: string; replyTo?: ReplyTo };
export function quoteInput(quote: DraftQuote | undefined): Reference;
export function quoteInput(quote: DraftQuote | undefined, body: string): Reference & { body: string };
export function quoteInput(quote: DraftQuote | undefined, body?: string) {
	const reference = quote && !quote.local ? { replyToId: quote.replyTo.id, replyTo: quote.replyTo } : {};
	if (body === undefined) return reference;
	return { ...reference, body: quote?.excerpt ? `> 「${quote.excerpt.replaceAll("\n", "\n> ")}」\n\n${body}` : body };
}

export function splitExcerpt(body: string) {
	const match = /^> 「(.*(?:\n> .*)*?)」\n\n/.exec(body);
	return match ? { excerpt: (match[1] ?? "").replaceAll("\n> ", "\n"), text: body.slice(match[0].length) } : undefined;
}

export function ComposerQuoteBar() {
	const { t } = useTranslation();
	const draft = useContext(ComposerQuoteContext);
	if (!draft) return null;
	const recording = draft.recording;
	return (
		<>
			{recording ? (
				<div
					data-recording-quote-draft
					className="flex w-full min-w-0 items-center gap-[var(--spacing-2)] border-b border-[var(--color-border-subtle)] px-[var(--spacing-2)] py-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]"
				>
					<RecordingGlyph size={16} aria-hidden="true" />
					<span className="min-w-0 flex-1 truncate">{t("meetingRecorder.quoting")}</span>
					<IconButton
						size="sm"
						aria-label={t("meetingRecorder.omitQuote")}
						title={t("meetingRecorder.omitQuote")}
						onClick={recording.dismiss}
					>
						<X size={16} aria-hidden="true" />
					</IconButton>
				</div>
			) : null}
			{draft.quote ? (
				<QuoteSummary
					label={draft.quote.senderName}
					text={draft.quote.replyTo.snippet}
					hideLabel={!!draft.quote.direct}
					topic={draft.quote.topic}
					onDetachTopic={
						draft.quote.topic
							? () => {
									if (!draft.quote) return;
									const { topic: _removed, ...rest } = draft.quote;
									draft.setQuote(rest);
								}
							: undefined
					}
					cancel={() => draft.setQuote()}
				/>
			) : draft.readingQuote && draft.cancelReadingQuote ? (
				<QuoteSummary
					reading
					label={draft.readingQuote.label}
					text={draft.readingQuote.text}
					cancel={draft.cancelReadingQuote}
				/>
			) : null}
		</>
	);
}
function QuoteSummary({
	label,
	text,
	cancel,
	reading,
	hideLabel,
	topic,
	onDetachTopic,
}: {
	label: string;
	text: string;
	cancel: () => void;
	reading?: boolean;
	hideLabel?: boolean;
	topic?: { id: string; title: string } | undefined;
	onDetachTopic?: (() => void) | undefined;
}) {
	const { t } = useTranslation();
	return (
		<div
			data-message-quote-draft={reading ? undefined : true}
			data-reading-quote-draft={reading}
			className="flex w-full min-w-0 items-center gap-[var(--spacing-2)] overflow-hidden border-b border-[var(--color-border-subtle)] px-[var(--spacing-2)] py-[var(--spacing-1)] text-[var(--color-text-secondary)]"
		>
			<div className="min-w-0 flex-1 truncate border-s-[3px] border-[var(--color-border-subtle)] ps-[var(--spacing-2)] text-caption">
				<strong className={hideLabel ? "sr-only" : "me-[var(--spacing-2)] font-medium"}>{label}</strong>
				<span>{text}</span>
			</div>
			{topic ? (
				<span
					data-quote-topic-pill={topic.id}
					className="inline-flex max-w-[40%] shrink-0 items-center gap-[var(--spacing-1)] rounded-[var(--radius-full)] bg-[var(--color-accent-subtle)] px-[var(--spacing-2)] py-[var(--spacing-hair)] text-micro font-medium text-[var(--color-accent-text)]"
				>
					<span className="truncate">→ {topic.title}</span>
					{onDetachTopic ? (
						<button
							type="button"
							className="inline-flex shrink-0 cursor-pointer items-center rounded-[var(--radius-full)] text-[var(--color-accent-text)] hover:opacity-80 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
							aria-label={t("tasks.topicDetachRoute", { title: topic.title })}
							onClick={onDetachTopic}
						>
							<X size={12} aria-hidden="true" />
						</button>
					) : null}
				</span>
			) : null}
			<IconButton
				size="sm"
				className="shrink-0"
				aria-label={t("chat.cancelQuote")}
				title={t("chat.cancelQuote")}
				onClick={cancel}
			>
				<X size={16} aria-hidden="true" />
			</IconButton>
		</div>
	);
}
