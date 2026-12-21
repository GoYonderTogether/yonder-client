import { conversationBotOwner } from "@yonder/chat-model";
import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { Avatar, cn, IconButton } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Ellipsis, Search } from "lucide-react";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ChatPopoverContent, type WebChatAnchor, WebChatPopover } from "../app/web-chat-popover.tsx";
import { BotName } from "../features/members/index.ts";
import { botAvatarLook } from "../features/shared/bot-avatar-art.ts";
import { BotMotion } from "./bot-motion.tsx";
import {
	ConversationActions,
	ConversationSearch,
	type HistoryProps,
	type SearchReturn,
} from "./conversation-search.tsx";
import { MessageMenu, pauseReplyMenuItem } from "./message-menu.tsx";
import { BotTabWork } from "./unread-badge.tsx";
import { type BotActivity, useBotAction } from "./use-bot-action.ts";
import { type MenuPoint, useLongPress } from "./use-long-press.ts";

const caption =
	"glass-control flex w-fit min-w-0 max-w-full items-center gap-[var(--spacing-1)] px-[var(--spacing-2)] py-[calc(var(--spacing-1)/2)] text-center text-body font-medium text-[var(--color-text-primary)]";

export function ConversationAgentHeader({
	agent,
	conversation,
	ownedAgent,
	title,
	statusText,
	activity,
	work,
	working,
	reply,
	status,
	onOpen,
	inline = false,
}: {
	agent: ConversationMember;
	conversation: Conversation;
	ownedAgent: Member | undefined;
	title: string;
	statusText: string | undefined;
	activity: BotActivity;
	work?: { titles: string[]; step: string | undefined } | undefined;
	/** The Bot has an accepted reply still running: the name line says so until the reply lands. */
	working: boolean;
	reply: { id: string; stop: () => void } | undefined;
	status?: ConversationBotSettings | undefined;
	onOpen?: (() => void) | undefined;
	inline?: boolean;
}) {
	const { t } = useTranslation();
	const workingLabel = !inline ? (statusText ?? (working ? t("chat.agentStatus.working") : undefined)) : undefined;
	const ownChat = !inline && !!ownedAgent && !conversation.visit;
	const primary = ownChat && ownedAgent.isDefault;
	const action = useBotAction(conversation.id, activity, (work?.titles.length ?? 0) > 1);
	const showWork = useContext(BotTabWork);
	const busy =
		ownChat && activity.visible && action !== "listening" && (!!activity.status || activity.run?.status === "running");
	useLayoutEffect(() => {
		if (!showWork || !busy) return;
		showWork(true);
		return () => showWork(false);
	}, [showWork, busy]);
	const classic = botAvatarLook(agent.avatarUrl) === "classic" || (!agent.avatarUrl && !agent.avatarColor);
	const moreTasks = (work?.titles.length ?? 0) - 1;
	const [menu, setMenu] = useState<{ point: MenuPoint; replyId: string } | null>(null);
	if (menu && menu.replyId !== reply?.id) setMenu(null);
	// A touch hold must not synthesize an identity click on release, even when there is no active-reply menu.
	const { handlers } = useLongPress(
		reply ? (point) => setMenu({ point, replyId: reply.id }) : onOpen ? () => undefined : undefined,
	);
	const label = t("botStatus.title");
	const Identity = onOpen ? "button" : "div";
	const trigger = (anchor?: WebChatAnchor) => (
		<Identity
			data-chat-agent-identity
			aria-description={workingLabel ? `${title} · ${workingLabel}` : title}
			{...(onOpen ? { type: "button" as const, onClick: onOpen, "aria-label": label } : {})}
			{...handlers}
			aria-haspopup={reply ? "menu" : undefined}
			{...anchor}
			tabIndex={!onOpen && reply ? 0 : undefined}
			className={cn(
				"flex items-center gap-[var(--spacing-1)] rounded-[var(--radius-full)] select-none [-webkit-touch-callout:none] [touch-action:manipulation] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]",
				inline ? "min-w-0 max-w-full" : "w-fit max-w-[75%] flex-col",
				onOpen && "cursor-pointer",
			)}
		>
			<span
				data-chat-agent-avatar
				title={title}
				className={cn(
					"glass-control relative flex shrink-0 p-[calc(var(--spacing-1)/2)]",
					inline ? "size-7" : "size-12",
				)}
			>
				{ownChat && classic ? (
					<BotMotion action={action} />
				) : (
					<Avatar
						name={title}
						src={classic ? undefined : agent.avatarUrl}
						color={classic ? undefined : agent.avatarColor}
						kind="bot"
						presence={workingLabel ? "working" : primary ? "idle" : undefined}
						size={inline ? 28 : 48}
						className="size-full! rounded-[var(--radius-full)]!"
					/>
				)}
			</span>
			{workingLabel ? (
				<span data-chat-agent-task role="status" aria-label={workingLabel} title={workingLabel} className={caption}>
					<span className="min-w-0 truncate">{work?.step ?? work?.titles[0] ?? workingLabel}</span>
					{moreTasks > 0 && (
						<span aria-hidden className="shrink-0 text-caption tabular-nums text-[var(--color-text-secondary)]">
							+{moreTasks}
						</span>
					)}
				</span>
			) : primary ? (
				<span data-chat-agent-name className={caption} title={title}>
					<span data-bot-display-name className="min-w-0 truncate">
						{title}
					</span>
				</span>
			) : (
				<span data-chat-agent-name className={caption} title={title}>
					<BotName
						name={title}
						ownedBot={ownedAgent}
						owner={conversationBotOwner(agent, conversation)}
						compact="header"
					/>
				</span>
			)}
		</Identity>
	);
	return (
		<section
			data-chat-agent-title
			aria-label={title}
			className={cn(
				"flex flex-col items-center gap-[var(--spacing-1)]",
				inline ? "min-w-0 max-w-[min(20vi,16em)]" : "relative px-[var(--spacing-4)]",
			)}
		>
			{status ? (
				<WebChatPopover label={label} statusText={workingLabel} trigger={trigger}>
					{status}
				</WebChatPopover>
			) : (
				trigger()
			)}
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

export type ConversationBotSettings = ChatPopoverContent;

export function ConversationSettingsButton({
	onOpen,
	bot,
	...history
}: HistoryProps & {
	onOpen: () => void;
	bot: boolean;
}) {
	const { t } = useTranslation();
	const searchOnly = bot && history.conversation.isPrimary;
	const resume = useRef<SearchReturn | null>(null);
	const [searching, setSearching] = useState(false);
	const label = t(searchOnly ? "messages.searchHistory" : bot ? "messages.actions" : "chat.settings");
	const Icon = searchOnly ? Search : Ellipsis;
	const trigger = (anchor?: WebChatAnchor) => (
		<IconButton
			size="sm"
			aria-label={label}
			aria-haspopup="dialog"
			title={label}
			onClick={searchOnly ? () => setSearching(true) : onOpen}
			{...anchor}
		>
			<Icon size={ICON_SIZE.md} aria-hidden="true" />
		</IconButton>
	);
	if (!bot) return trigger();
	if (searchOnly)
		return (
			<>
				{trigger()}
				{searching && (
					<ConversationSearch
						key={history.conversation.id}
						{...history}
						resume={resume}
						close={() => setSearching(false)}
					/>
				)}
			</>
		);
	return (
		<WebChatPopover label={label} trailing trigger={trigger}>
			{(close) => (
				<ConversationActions
					{...history}
					onJump={(id) => {
						close();
						history.onJump(id);
					}}
				/>
			)}
		</WebChatPopover>
	);
}
