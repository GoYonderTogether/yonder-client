import { MessageBubble, MessageRun } from "@yonder/chat-presentation";
import { useTranslation } from "react-i18next";
import { ReplyStopButton } from "./reply-stop-button.tsx";
import "./bot-waiting-bubble.css";

export function BotWaitingBubble({ onStop }: { onStop?: (() => void) | undefined }) {
	const { t } = useTranslation();
	return (
		<MessageRun as="div" self={false}>
			<div className="group flex items-center gap-[var(--spacing-2)] self-start" data-bot-waiting>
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
				{onStop ? <ReplyStopButton onStop={onStop} /> : null}
			</div>
		</MessageRun>
	);
}
