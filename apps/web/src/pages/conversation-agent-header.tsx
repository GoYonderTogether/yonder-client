import { conversationBotOwner } from "@yonder/chat-model";
import { BotName } from "@yonder/feature-members";
import type { Conversation, ConversationMember, ItemSummary, Member } from "@yonder/protocol";
import { Avatar, cn, IconButton } from "@yonder/ui-components";
import { Activity, Ellipsis, Settings, Square } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { MessageMenu, type MessageMenuItem, type MessageMenuTarget } from "./message-menu.tsx";
import { useLongPress } from "./use-long-press.ts";

export function ConversationAgentHeader({
	agent,
	conversation,
	ownedAgent,
	title,
	statusText,
	working,
	onOpen,
	onStop,
	onOpenIdentity,
	runningTasks,
	onStopTask,
	inline = false,
}: {
	agent: ConversationMember;
	conversation: Conversation;
	ownedAgent: Member | undefined;
	title: string;
	statusText: string | undefined;
	/** The Bot has an accepted reply still running: the name line says so until the reply lands. */
	working: boolean;
	onOpen: ((initialActivity?: boolean) => void) | undefined;
	onStop?: (() => void) | undefined;
	onOpenIdentity?: (() => void) | undefined;
	runningTasks?: readonly ItemSummary[] | undefined;
	onStopTask?: ((id: string) => void) | undefined;
	inline?: boolean;
}) {
	const { t } = useTranslation();
	const workingLabel = !inline ? (statusText ?? (working ? t("chat.agentStatus.working") : undefined)) : undefined;
	const [menu, setMenu] = useState<MessageMenuTarget | null>(null);
	const rows: MessageMenuItem[] = [];
	if (onStop)
		rows.push({
			id: "stop",
			label: t("botStatus.stopReply"),
			icon: <Square size={16} fill="currentColor" />,
			run: onStop,
		});
	if (onStopTask && runningTasks) {
		for (const task of runningTasks.slice(0, 3))
			rows.push({
				id: "stop-task",
				key: task.id,
				label: t("botStatus.stopNamedTask", { title: task.title }),
				icon: <Square size={16} fill="currentColor" />,
				run: () => onStopTask(task.id),
			});
	}
	if (onOpen)
		rows.push({
			id: "status",
			label: t(onStopTask && (runningTasks?.length ?? 0) > 3 ? "botStatus.viewAllRunning" : "botStatus.title"),
			icon: <Activity size={16} />,
			run: () => onOpen(Boolean(onStopTask && (runningTasks?.length ?? 0) > 3)),
		});
	if (onOpenIdentity)
		rows.push({
			id: "profile",
			label: t(ownedAgent ? "bots.settings" : "members.card.title"),
			icon: <Settings size={16} />,
			run: onOpenIdentity,
		});
	const { handlers } = useLongPress(rows.length ? (point) => setMenu({ ...point, items: rows }) : undefined);
	const Identity = onOpen ? "button" : "div";
	return (
		<section
			data-chat-agent-title
			aria-label={title}
			className={cn(
				"flex flex-col items-center gap-[var(--spacing-1)]",
				inline ? "min-w-0 max-w-[min(20vi,16em)]" : "px-[var(--spacing-4)]",
			)}
		>
			<Identity
				data-chat-agent-identity={onOpen ? true : undefined}
				{...handlers}
				className={
					onOpen
						? "flex w-fit max-w-[75%] flex-col items-center gap-[var(--spacing-1)] rounded-[var(--radius-full)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
						: inline
							? "flex min-w-0 max-w-full items-center gap-[var(--spacing-1)]"
							: "contents"
				}
				{...(onOpen
					? {
							type: "button",
							"aria-label": t("botStatus.title"),
							"aria-haspopup": "dialog" as const,
							onClick: () => onOpen(),
						}
					: {})}
			>
				<span data-chat-agent-avatar className="flex">
					<Avatar
						name={title}
						src={agent.avatarUrl}
						color={agent.avatarColor}
						kind="bot"
						size={inline ? 28 : 48}
						className="rounded-[var(--radius-full)]!"
					/>
				</span>
				<span
					data-chat-agent-name
					className={cn(
						"w-fit text-center text-body font-medium text-[var(--color-text-primary)]",
						inline || onOpen ? "min-w-0 max-w-full" : "max-w-[75%]",
					)}
					title={workingLabel ?? title}
				>
					{workingLabel ? (
						<span role="status" className="block truncate">
							{workingLabel}
						</span>
					) : (
						<BotName
							name={title}
							ownedBot={ownedAgent}
							owner={conversationBotOwner(agent, conversation)}
							compact="header"
						/>
					)}
				</span>
			</Identity>
			{menu ? <MessageMenu target={menu} onClose={() => setMenu(null)} /> : null}
		</section>
	);
}

export function ConversationAgentStatus({ text }: { text: string }) {
	return (
		<div role="status" className="max-w-full text-center text-caption text-[var(--color-text-secondary)]" title={text}>
			<span className="line-clamp-2 wrap-anywhere">{text}</span>
		</div>
	);
}

export type ConversationBotSettings = {
	active: boolean;
	expanded: boolean;
	collapsedTabCount: number | undefined;
	toggle: () => void;
	openStatus: (initialActivity?: boolean) => void;
};

export function ConversationSettingsButton({
	onOpen,
	botStatus,
	botSettings,
}: {
	onOpen: () => void;
	botStatus: boolean;
	botSettings: ConversationBotSettings | undefined;
}) {
	const { t } = useTranslation();
	const label = t(botStatus ? "botStatus.title" : "chat.settings");
	const collapsedTabCount = botSettings?.collapsedTabCount;
	return (
		<IconButton
			aria-label={label}
			aria-expanded={botSettings?.expanded}
			aria-haspopup={botSettings ? undefined : "dialog"}
			data-detail-reveal={botSettings?.active && !botSettings.expanded ? "" : undefined}
			className={collapsedTabCount ? "w-auto!" : undefined}
			title={label}
			onClick={onOpen}
		>
			<Ellipsis size={20} aria-hidden="true" className={collapsedTabCount ? "ms-[var(--spacing-2)]" : undefined} />
			{collapsedTabCount ? (
				<span className="me-[var(--spacing-2)] font-medium text-micro tabular-nums">{collapsedTabCount}</span>
			) : null}
		</IconButton>
	);
}
