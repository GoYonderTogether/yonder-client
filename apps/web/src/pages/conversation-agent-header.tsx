import { conversationBotOwner } from "@yonder/chat-model";
import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { Avatar, cn, IconButton } from "@yonder/ui-components";
import { SidebarToggleButton } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Ellipsis, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { WebChatPopover } from "../app/web-chat-popover.tsx";
import { BotName } from "../features/members/index.ts";
import { MessageMenu, pauseReplyMenuItem } from "./message-menu.tsx";
import { type MenuPoint, useLongPress } from "./use-long-press.ts";
import "./conversation-agent-header.css";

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
					"flex items-center gap-[var(--spacing-1)] rounded-[var(--radius-full)] select-none [-webkit-touch-callout:none] [touch-action:manipulation] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]",
					inline ? "min-w-0 max-w-full" : "w-fit max-w-[75%] flex-col",
					onOpen && "cursor-pointer",
				)}
			>
				<span
					data-chat-agent-avatar
					className={cn("glass-control flex p-[calc(var(--spacing-1)/2)]", inline ? "size-7" : "size-12")}
				>
					<Avatar
						name={title}
						src={agent.avatarUrl}
						color={agent.avatarColor}
						kind="bot"
						size={inline ? 28 : 48}
						className="size-full! rounded-[var(--radius-full)]!"
					/>
				</span>
				<span
					data-chat-agent-name
					className="glass-control w-fit min-w-0 max-w-full px-[var(--spacing-2)] py-[calc(var(--spacing-1)/2)] text-center text-body font-medium text-[var(--color-text-primary)]"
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
	toolbar?:
		| {
				status: ReactNode;
				openStatus: () => void;
				closeStatus: () => void;
				openMore: () => void;
				sideOpen: boolean;
				toggleSide: () => void;
		  }
		| undefined;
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
	const toolbar = botSettings?.toolbar;
	if (toolbar) {
		const sideLabel = t(toolbar.sideOpen ? "nav.collapseDetails" : "nav.expandDetails");
		return (
			<div data-bot-chat-toolbar className="glass-control relative flex items-center gap-[var(--spacing-1)]">
				<WebChatPopover
					label={label}
					role="dialog"
					align="end"
					roomy
					open={Boolean(toolbar.status)}
					onOpenChange={(open) => (open ? toolbar.openStatus() : toolbar.closeStatus())}
					trigger={(anchor) => (
						<IconButton
							{...anchor}
							size="sm"
							aria-label={label}
							title={label}
							className="rounded-full aria-expanded:bg-[var(--color-bg-selected)]"
						>
							<SlidersHorizontal size={ICON_SIZE.md} aria-hidden="true" />
						</IconButton>
					)}
				>
					{() => toolbar.status}
				</WebChatPopover>
				<IconButton
					size="sm"
					className="rounded-full"
					aria-label={t("app.more")}
					title={t("app.more")}
					onClick={toolbar.openMore}
				>
					<Ellipsis size={ICON_SIZE.md} aria-hidden="true" />
				</IconButton>
				<SidebarToggleButton
					data-detail-reveal
					side="right"
					label={sideLabel}
					expanded={toolbar.sideOpen}
					onClick={toolbar.toggleSide}
				/>
			</div>
		);
	}
	const collapsedTabCount = botSettings?.collapsedTabCount;
	return (
		<IconButton
			size="sm"
			aria-label={label}
			aria-expanded={botSettings?.expanded}
			aria-haspopup={botSettings ? undefined : "dialog"}
			data-detail-reveal={botSettings?.active && !botSettings.expanded ? "" : undefined}
			className={collapsedTabCount ? "w-auto!" : undefined}
			title={label}
			onClick={onOpen}
		>
			<Ellipsis
				size={ICON_SIZE.md}
				aria-hidden="true"
				className={collapsedTabCount ? "ms-[var(--spacing-2)]" : undefined}
			/>
			{collapsedTabCount ? (
				<span className="me-[var(--spacing-2)] font-medium text-micro tabular-nums">{collapsedTabCount}</span>
			) : null}
		</IconButton>
	);
}
