import { MessageBubble } from "@yonder/chat-presentation";
import { type ReactNode, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { ComposerQuoteContext } from "../app/composer-quote.tsx";
import { copyText } from "../lib/clipboard.ts";
import { MessageActionIcon } from "./message-action-icon.tsx";
import { MessageMenu, type MessageMenuItem, type MessageMenuTarget } from "./message-menu.tsx";
import { useLongPress } from "./use-long-press.ts";

// Task introductions and external transcripts have no server message id or mutation permissions.
export function StaticMessageBubble({
	self,
	children,
	scope,
	id,
}: {
	self: boolean;
	children: ReactNode;
	scope?: string | undefined;
	id?: string;
}) {
	const { t } = useTranslation();
	const composer = useContext(ComposerQuoteContext);
	const [menu, setMenu] = useState<MessageMenuTarget | null>(null);
	const { handlers } = useLongPress(
		(point) => {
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
					label: t("chat.quote"),
					icon: <MessageActionIcon name="quote" />,
					run: () => onQuote(),
				});
			setMenu({ ...point, items, onQuote });
		},
		(target) => target instanceof Element && Boolean(target.closest("button,a,input,textarea,[role=button]")),
		true,
	);
	return (
		<div
			data-message-sender={self ? "self" : "other"}
			className={`flex min-w-0 ${self ? "justify-end" : "justify-start"} [@media(pointer:coarse)]:[&_.message-content]:select-none [@media(pointer:coarse)]:[-webkit-touch-callout:none]`}
			{...handlers}
		>
			<MessageBubble as="div" self={self}>
				{children}
			</MessageBubble>
			{menu && <MessageMenu target={menu} onClose={() => setMenu(null)} />}
		</div>
	);
}
