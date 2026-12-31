import { InteractionCard, MessageTime } from "@yonder/chat-presentation";
import type { Message } from "@yonder/protocol";
import { Button, ChatGlyph } from "@yonder/ui-components";
import { resolveLocale } from "@yonder/ui-i18n";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAskMainBot } from "../app/ask-main-bot.tsx";
import { MessageAttachments } from "./message-attachments.tsx";
import { MessageContent } from "./message-content.tsx";

export function ForwardedHistory({ message }: { message: Message }) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const [open, setOpen] = useState(false);
	const ask = useAskMainBot();
	const rows = message.forwardedMessages ?? [];
	const title = t("chat.forwardedHistory", { count: rows.length });
	const locale = resolveLocale(i18n.resolvedLanguage ?? i18n.language);
	const filesFor = (ids: string[]) => message.attachments.filter((file) => ids.includes(file.id));
	const close = () => setOpen(false);
	return (
		<>
			<InteractionCard
				as="div"
				title={title}
				label={title}
				glyph={<ChatGlyph size={ICON_SIZE.sm} aria-hidden="true" />}
				onOpen={() => setOpen(true)}
				aria-haspopup="dialog"
				detail={rows.slice(0, 3).map((row, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: immutable ordered snapshot, no original message identifiers
					<span className="block truncate" key={index}>
						{row.senderName}
						{row.delegatedByBot && ` · ${t("messages.delegated")}`} ·{" "}
						{row.body ||
							filesFor(row.attachmentIds)
								.map((file) => file.name)
								.join(", ")}
					</span>
				))}
			/>
			{open && (
				<Overlay
					open
					mode={mode}
					size="landscape"
					title={title}
					onClose={close}
					closeLabel={t("app.close")}
					mobileBackLabel={t("app.back")}
					footer={
						message.body && (
							<Button
								variant="primary"
								onClick={() => {
									if (!message.body) return;
									close();
									ask({ title, text: message.body, preserveQuote: true }, true);
								}}
							>
								{t("chat.askHistory")}
							</Button>
						)
					}
				>
					<ol className="mx-auto w-full max-w-[var(--width-reading)] divide-y divide-[var(--color-border-subtle)] px-[var(--spacing-5)]">
						{rows.map((row, index) => {
							const files = filesFor(row.attachmentIds);
							return (
								// biome-ignore lint/suspicious/noArrayIndexKey: immutable ordered snapshot
								<li key={index} className="flex min-w-0 flex-col gap-[var(--spacing-2)] py-[var(--spacing-4)]">
									<div className="flex items-baseline justify-between gap-[var(--spacing-3)] text-caption text-[var(--color-text-secondary)]">
										<span className="truncate font-medium">
											{row.senderName}
											{row.delegatedByBot && ` · ${t("messages.delegated")}`}
										</span>
										<MessageTime
											at={new Date(row.createdAt)}
											locale={locale}
											atStart={false}
											render={(text) => (
												<time className="shrink-0" dateTime={row.createdAt}>
													{text}
												</time>
											)}
										/>
									</div>
									{row.body && <MessageContent body={row.body} fromPerson />}
									{files.length > 0 && <MessageAttachments attachments={files} />}
								</li>
							);
						})}
					</ol>
				</Overlay>
			)}
		</>
	);
}
