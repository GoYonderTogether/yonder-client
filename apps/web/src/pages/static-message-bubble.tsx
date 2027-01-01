import { MessageBubble, MessageRun } from "@yonder/chat-presentation";
import { type ReactNode, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { ComposerQuoteContext } from "../app/composer-quote.tsx";
import { copyText } from "../lib/clipboard.ts";
import { LongMessageCollapse } from "./long-message-collapse.tsx";
import { MessageActionIcon } from "./message-action-icon.tsx";
import { MessageFullscreenReader } from "./message-fullscreen-reader.tsx";
import { MessageMenu, type MessageMenuItem, type MessageMenuTarget } from "./message-menu.tsx";
import { useMessagePress } from "./message-press-target.ts";

/** Render a task artifact using chat presentation without manufacturing a chat message. */
export function TaskBubble({
	self = false,
	...contents
}: Omit<Parameters<typeof StaticMessageBubble>[0], "self"> & { self?: boolean }) {
	return (
		<MessageRun as="div" self={self}>
			<StaticMessageBubble self={self} {...contents} />
		</MessageRun>
	);
}

// Task introductions and external transcripts have no server message id or mutation permissions.
export function StaticMessageBubble({
	self,
	header,
	children,
	scope,
	id,
}: {
	self: boolean;
	header?: ReactNode;
	children: ReactNode;
	scope?: string | undefined;
	id?: string;
}) {
	const { t } = useTranslation();
	const composer = useContext(ComposerQuoteContext);
	const [menu, setMenu] = useState<MessageMenuTarget | null>(null);
	const [readerOrigin, setReaderOrigin] = useState<HTMLElement | null>(null);
	const { handlers, pressed } = useMessagePress((point) => {
		const body = point.from.querySelector(".message-content")?.textContent?.trim();
		if (!body) return;
		const items: MessageMenuItem[] = [
			{ id: "copy", label: t("app.copy"), icon: <MessageActionIcon name="copy" />, run: () => void copyText(body) },
		];
		const onQuote =
			scope && id && composer?.conversationId === scope
				? (selected = body) =>
						composer.setQuote({
							local: true,
							direct: true,
							senderName: "",
							excerpt: selected,
							replyTo: { id, senderId: "", snippet: selected },
						})
				: undefined;
		if (onQuote)
			items.push({
				id: "quote",
				label: t("chat.replyToMessage"),
				icon: <MessageActionIcon name="quote" />,
				run: () => {
					onQuote();
					composer?.focusEditor?.();
				},
			});
		setMenu({ ...point, items, onQuote });
	}, setReaderOrigin);
	// Keep prompts visible above the report. Cards and file controls have no text id.
	const content = (inline: boolean) => {
		const body =
			inline && id && children ? (
				<LongMessageCollapse key={id} messageId={id} self={self} streaming={false}>
					{children}
				</LongMessageCollapse>
			) : (
				children
			);
		if (!header) return body;
		return (
			<section className="flex min-w-0 flex-col gap-[var(--spacing-2)] [overflow-wrap:anywhere]">
				{header}
				{body}
			</section>
		);
	};
	return (
		<div
			data-long-press={pressed || undefined}
			data-message-sender={self ? "self" : "other"}
			className={`flex min-w-0 ${self ? "justify-end" : "justify-start"} [@media(pointer:coarse)]:[&_.message-content]:select-none [@media(pointer:coarse)]:[-webkit-touch-callout:none]`}
			{...handlers}
		>
			<MessageBubble as="div" self={self} menu>
				{content(true)}
			</MessageBubble>
			{menu && <MessageMenu target={menu} onClose={() => setMenu(null)} />}
			<MessageFullscreenReader
				open={Boolean(readerOrigin)}
				origin={readerOrigin}
				label={t("chat.messageReaderTitle")}
				onClose={() => setReaderOrigin(null)}
			>
				{content(false)}
			</MessageFullscreenReader>
		</div>
	);
}
