import type { Message } from "@yonder/protocol";
import { useTranslation } from "react-i18next";
import "./message-quote.css";

export function quoteSnippet(message: Message) {
	const text = message.body?.trim() || message.attachments[0]?.name || message.meeting?.title || "";
	return Array.from(text.replace(/\s+/g, " ")).slice(0, 80).join("");
}

export function MessageQuote({
	replyTo,
	senderName,
	onJump,
}: {
	replyTo: NonNullable<Message["replyTo"]>;
	senderName: string;
	onJump: ((messageId: string, keyboard: boolean, button: HTMLButtonElement) => void) | undefined;
}) {
	const { t } = useTranslation();
	const author = replyTo.delegatedByBot ? `${senderName} · ${t("messages.delegated")}` : senderName;
	const status = replyTo.recalled ? t("chat.quoteRecalled") : replyTo.missing ? t("chat.quoteUnavailable") : null;
	const content = (
		<span className="message-quote-content">
			{status ?? (replyTo.snippet ? `${author}: ${replyTo.snippet}` : author)}
		</span>
	);
	if (replyTo.missing || !onJump)
		return (
			<blockquote className="message-quote" data-message-quote>
				{content}
			</blockquote>
		);
	return (
		<button
			type="button"
			className="message-quote"
			data-message-quote
			onClick={(event) => onJump(replyTo.id, event.detail === 0, event.currentTarget)}
		>
			{content}
		</button>
	);
}
