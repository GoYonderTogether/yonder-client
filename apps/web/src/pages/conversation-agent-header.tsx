import { conversationBotOwner } from "@yonder/chat-model";
import { BotName } from "@yonder/feature-members";
import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { Avatar, cn, IconButton } from "@yonder/ui-components";
import { Ellipsis, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { WebChatPopover } from "../app/web-chat-popover.tsx";
import { MessageMenu, pauseReplyMenuItem } from "./message-menu.tsx";
import { type MenuPoint, useLongPress } from "./use-long-press.ts";

export function ConversationAgentHeader({
	agent,
	conversation,
	ownedAgent,
	title,
	statusText,
	working,
	reply,
	onOpen,
	inline = false,
}: {
	agent: ConversationMember;
	conversation: Conversation;
	ownedAgent: Member | undefined;
	title: string;
	statusText: string | undefined;
	/** The Bot has an accepted reply still running: the name line says so until the reply lands. */
	working: boolean;
	reply: { id: string; stop: () => void } | undefined;
	onOpen?: (() => void) | undefined;
	inline?: boolean;
}) {
	const { t } = useTranslation();
	const workingLabel = !inline ? (statusText ?? (working ? t("chat.agentStatus.working") : undefined)) : undefined;
	const [menu, setMenu] = useState<{ point: MenuPoint; replyId: string } | null>(null);
	if (menu && menu.replyId !== reply?.id) setMenu(null);
	// A touch hold must not synthesize an identity click on release, even when there is no active-reply menu.
	const { handlers } = useLongPress(
		reply ? (point) => setMenu({ point, replyId: reply.id }) : onOpen ? () => undefined : undefined,
	);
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
				data-chat-agent-identity
				{...(onOpen ? { type: "button" as const, onClick: onOpen, "aria-label": title } : {})}
				{...handlers}
				aria-haspopup={reply ? "menu" : undefined}
				tabIndex={!onOpen && reply ? 0 : undefined}
				className={cn(
					"flex items-center gap-[var(--spacing-1)] rounded-[var(--radius-full)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]",
					inline ? "min-w-0 max-w-full" : "w-fit max-w-[75%] flex-col",
					onOpen && "cursor-pointer",
				)}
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
					className="w-fit min-w-0 max-w-full text-center text-body font-medium text-[var(--color-text-primary)]"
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
			{menu && reply?.id === menu.replyId ? (
				<MessageMenu
					target={{ ...menu.point, items: [pauseReplyMenuItem(t("botStatus.pauseReply"), reply.stop)] }}
					onClose={() => setMenu(null)}
				/>
			) : null}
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
	compact?: { content: ReactNode; dismiss: () => void } | undefined;
	toggle: () => void;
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
	const compact = botSettings?.compact;
	if (compact) {
		return (
			<WebChatPopover
				label={label}
				role="dialog"
				align="end"
				open={Boolean(compact.content)}
				onOpenChange={(open) => (open ? onOpen() : compact.dismiss())}
				trigger={(anchor) => (
					<IconButton
						{...anchor}
						aria-label={label}
						title={label}
						className="rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-base)]"
					>
						<Ellipsis size={20} aria-hidden="true" />
					</IconButton>
				)}
			>
				{(close) => (
					<>
						<div className="flex justify-end px-[var(--spacing-2)]">
							<IconButton size="sm" aria-label={t("app.close")} onClick={close}>
								<X size={16} aria-hidden="true" />
							</IconButton>
						</div>
						<section aria-label={label}>{compact.content}</section>
					</>
				)}
			</WebChatPopover>
		);
	}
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
