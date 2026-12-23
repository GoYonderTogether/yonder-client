import { MessageBubble, MessageRun } from "@yonder/chat-presentation";
import type { Run } from "@yonder/protocol";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageMenu, type MessageMenuTarget, pauseReplyMenuItem } from "./message-menu.tsx";
import { taskStatement } from "./task-brief.ts";
import { useLongPress } from "./use-long-press.ts";
import "./bot-waiting-bubble.css";

export function BotWaitingBubble({
	onStop,
	onOpen,
	run,
	activity,
}: {
	onStop?: (() => void) | undefined;
	onOpen?: (() => void) | undefined;
	run?: Run | undefined;
	activity?: string | undefined;
}) {
	// Only display a user-facing label from this reply. Never read tool inputs or linked resources.
	const lastActivity = run?.activity?.at(-1);
	const step =
		run?.status === "running"
			? run.current?.label.trim() || (lastActivity?.ref?.kind === "item" ? null : lastActivity?.label)
			: null;
	const label = taskStatement(step, "") ?? activity?.trim();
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
				className="min-w-0 max-w-[var(--message-bubble-width)] self-start select-none [&>.message-bubble]:max-w-full! rounded-[var(--radius-control-sm)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent)] data-[long-press]:[&>.message-bubble]:bg-[var(--color-bg-hover)]!"
				data-bot-waiting
				data-long-press={pressed || undefined}
				aria-haspopup={onStop ? "menu" : undefined}
				tabIndex={onStop ? 0 : undefined}
				{...handlers}
			>
				<MessageBubble as="div" self={false}>
					<span className="flex min-w-0 items-start gap-[var(--spacing-2)]">
						<span aria-hidden="true" className="bot-waiting-dots shrink-0">
							<i />
							<i />
							<i />
						</span>
						<span
							role="status"
							aria-atomic="true"
							className={label ? "min-w-0 text-body wrap-anywhere text-[var(--color-text-secondary)]" : "sr-only"}
						>
							{label || t("chat.agentStatus.typing")}
						</span>
						{onOpen && label ? (
							<ChevronRight
								className="size-[var(--icon-sm)] shrink-0 self-center text-[var(--color-text-tertiary)]"
								aria-hidden
							/>
						) : null}
					</span>
					{onOpen && label ? (
						<button
							className="absolute inset-0 cursor-pointer rounded-[inherit] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
							type="button"
							onClick={onOpen}
							aria-label={label}
						/>
					) : null}
				</MessageBubble>
			</div>
			{menu && onStop ? <MessageMenu target={menu} onClose={() => setMenu(null)} /> : null}
		</MessageRun>
	);
}
