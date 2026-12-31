import type { Message } from "@yonder/protocol";
import { useShellChrome } from "@yonder/ui-shell";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { splitExcerpt } from "../app/composer-quote.tsx";
import { MessageFullscreenReader } from "./message-fullscreen-reader.tsx";
import "./message-quote.css";

export function quoteSnippet(message: Message) {
	const text = message.body?.trim() || message.attachments[0]?.name || message.meeting?.title || "";
	return Array.from(text.replace(/\s+/g, " ")).slice(0, 80).join("");
}

export function MessageQuote({
	replyTo,
	source,
	senderName,
	onJump,
}: {
	replyTo: NonNullable<Message["replyTo"]>;
	source?: Message | undefined;
	senderName: string;
	onJump: ((messageId: string, keyboard: boolean, button: HTMLButtonElement) => void) | undefined;
}) {
	const { t } = useTranslation();
	const author = replyTo.delegatedByBot ? `${senderName} · ${t("messages.delegated")}` : senderName;
	const { mode } = useShellChrome();
	const [origin, setOrigin] = useState<HTMLButtonElement | null>(null);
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
	const preview = mode === "mobile" && !status && !!replyTo.snippet;
	const body =
		origin && source?.body && !source.recalled
			? ((source.replyTo ? splitExcerpt(source.body)?.text : undefined) ?? source.body)
			: undefined;
	return (
		<>
			<button
				type="button"
				className="message-quote"
				data-message-quote
				aria-haspopup={preview ? "dialog" : undefined}
				onClick={(event) => {
					// While holding to talk the recording overlay covers the reader’s jump control.
					if (preview && !document.querySelector(".composer-recording")) setOrigin(event.currentTarget);
					else onJump(replyTo.id, event.detail === 0, event.currentTarget);
				}}
			>
				{content}
			</button>
			{origin && preview && (
				<MessageFullscreenReader
					open
					origin={origin}
					label={t("chat.messageReaderTitle")}
					onClose={() => {
						setOrigin(null);
						origin.focus({ preventScroll: true });
					}}
					footer={
						<div className="message-quote-footer">
							<button
								type="button"
								onClick={(event) => {
									setOrigin(null);
									onJump(replyTo.id, event.detail === 0, origin);
								}}
							>
								{t("chat.locateQuote")}
								<ChevronRight size={16} aria-hidden />
							</button>
						</div>
					}
				>
					<p className="message-quote-text">{body || replyTo.snippet}</p>
				</MessageFullscreenReader>
			)}
		</>
	);
}
