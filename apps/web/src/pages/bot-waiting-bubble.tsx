import { MessageBubble, MessageRun } from "@yonder/chat-presentation";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageMenu, type MessageMenuTarget, pauseReplyMenuItem } from "./message-menu.tsx";
import { useLongPress } from "./use-long-press.ts";
import "./bot-waiting-bubble.css";

export function BotWaitingBubble({ onStop }: { onStop?: (() => void) | undefined }) {
	const { t } = useTranslation();
	const [menu, setMenu] = useState<MessageMenuTarget | null>(null);
	const { handlers, pressed } = useLongPress(
		onStop
			? (point) => setMenu({ ...point, items: [pauseReplyMenuItem(t("botStatus.pauseReply"), onStop)] })
			: undefined,
	);
	return (
		<MessageRun as="div" self={false}>
			<div
				className="self-start select-none rounded-[var(--radius-control-sm)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent)] data-[long-press]:[&>.message-bubble]:bg-[var(--color-bg-hover)]!"
				data-bot-waiting
				data-long-press={pressed || undefined}
				aria-haspopup={onStop ? "menu" : undefined}
				tabIndex={onStop ? 0 : undefined}
				{...handlers}
			>
				<MessageBubble as="div" self={false}>
					<span role="status" className="sr-only">
						{t("chat.agentStatus.typing")}
					</span>
					<span aria-hidden="true" className="bot-waiting-dots">
						<i />
						<i />
						<i />
					</span>
				</MessageBubble>
			</div>
			{menu && onStop ? <MessageMenu target={menu} onClose={() => setMenu(null)} /> : null}
		</MessageRun>
	);
}
