import type { Message } from "@yonder/protocol";
import { IconButton, RecordingGlyph } from "@yonder/ui-components";
import { X } from "lucide-react";
import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";

type ReplyTo = NonNullable<Message["replyTo"]>;
export type DraftQuote = { replyTo: ReplyTo; senderName: string; excerpt?: string; local?: boolean; direct?: boolean };

export const ComposerQuoteContext = createContext<{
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
			{draft.quote ? <MessageQuote draft={{ quote: draft.quote, setQuote: draft.setQuote }} /> : null}
		</>
	);
}
function MessageQuote({ draft }: { draft: { quote: DraftQuote; setQuote: (quote?: DraftQuote) => void } }) {
	const { t } = useTranslation();
	const { replyTo, senderName } = draft.quote;
	return (
		<div
			data-message-quote-draft
			className="flex w-full min-w-0 items-center gap-[var(--spacing-2)] overflow-hidden border-b border-[var(--color-border-subtle)] px-[var(--spacing-2)] py-[var(--spacing-1)] text-[var(--color-text-secondary)]"
		>
			<div className="min-w-0 flex-1 truncate border-s-[3px] border-[var(--color-border-subtle)] ps-[var(--spacing-2)] text-caption">
				<strong className={draft.quote.direct ? "sr-only" : "me-[var(--spacing-2)] font-medium"}>{senderName}</strong>
				<span>{replyTo.snippet}</span>
			</div>
			<IconButton
				size="sm"
				className="shrink-0"
				aria-label={t("chat.cancelQuote")}
				title={t("chat.cancelQuote")}
				onClick={() => draft.setQuote()}
			>
				<X size={16} aria-hidden="true" />
			</IconButton>
		</div>
	);
}
