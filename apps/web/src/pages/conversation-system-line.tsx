import type { CachedMessage } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";
import { systemEventText } from "../features/members/index.ts";
import { MemoryUpdatedLine } from "./memory-updated-line.tsx";

/**
 * One group lifecycle event, drawn the way every chat app draws it: a muted centred line with no
 * bubble, avatar or actions (19 3.3). The sentence comes from the stored event, so the same row
 * reads correctly in Chinese and in English, and an event nothing can be said about stays out.
 */
export function SystemLine({ message, recalledText }: { message: CachedMessage; recalledText?: string }) {
	const { t } = useTranslation();
	if (!recalledText && message.system?.event === "memory_updated")
		return <MemoryUpdatedLine messageId={message.id} event={message.system} />;
	const text = recalledText ?? (message.system ? systemEventText(message.system, t) : "");
	if (!text) return null;
	return (
		<p
			key={message.id}
			data-message-id={message.id}
			data-message-system
			role="note"
			className="mx-auto max-w-full px-[var(--spacing-4)] text-center text-caption wrap-anywhere text-[var(--color-text-tertiary)]"
		>
			{text}
		</p>
	);
}
