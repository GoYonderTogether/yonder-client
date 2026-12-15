import { Button } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Reply } from "lucide-react";
import { useContext } from "react";
import { useTranslation } from "react-i18next";
import { ComposerQuoteContext } from "../../app/composer-quote.tsx";
import { documentPreview } from "../message-preview.ts";

export function IdeaQuote({
	id,
	title,
	body,
	url,
	compact,
}: {
	id: string;
	title: string;
	body: string;
	url?: string | undefined;
	compact?: boolean;
}) {
	const { t } = useTranslation();
	const composer = useContext(ComposerQuoteContext);
	const quote = () => {
		if (!composer?.conversationId) return;
		const words = Array.from(documentPreview(body));
		const text = words.length > 72 ? `${words.slice(0, 72).join("").trimEnd()}…` : words.join("");
		const snippet = [title, text].filter(Boolean).join(" · ");
		// This is a local excerpt, never an in-chat reply to an inspiration or goal id.
		composer.setQuote({
			local: true,
			direct: true,
			senderName: "",
			replyTo: { id, senderId: "", snippet },
			excerpt: url ? `${snippet}\n${url}` : snippet,
		});
		composer.focusEditor?.();
	};
	return (
		<Button
			size="sm"
			variant={compact ? "ghost" : "link"}
			disabled={!composer?.conversationId}
			onMouseDown={(event) => event.preventDefault()}
			onClick={quote}
		>
			<Reply size={ICON_SIZE.sm} aria-hidden />
			{t("chat.quote")}
		</Button>
	);
}
