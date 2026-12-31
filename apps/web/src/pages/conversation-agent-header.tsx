import { conversationBotOwner } from "@yonder/chat-model";
import type { Conversation, ConversationMember, ItemSummary, Member } from "@yonder/protocol";
import { cn, IconButton } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight, Ellipsis } from "lucide-react";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isPeopleConversation } from "../app/conversation-path.ts";
import { type ChatPopoverContent, type WebChatAnchor, WebChatPopover } from "../app/web-chat-popover.tsx";
import { BotName } from "../features/members/index.ts";
import { BotPresenceAvatar } from "./bot-presence-avatar.tsx";
import { ConversationActions, type HistoryProps, type SearchReturn } from "./conversation-search.tsx";
import { MessageMenu, pauseReplyMenuItem } from "./message-menu.tsx";
import { SearchLauncher } from "./search-surface.tsx";
import { shortTaskTitle } from "./short-task-title.ts";
import { StatusText } from "./status-text.tsx";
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
	tasks,
	onOpenTask,
	working,
	reply,
	status,
	onOpen,
	inline = false,
	avatarOnly = false,
}: {
	agent: ConversationMember;
	conversation: Conversation;
	ownedAgent: Member | undefined;
	title: string;
	statusText: string | undefined;
	activity: BotActivity;
	tasks: ItemSummary[];
	onOpenTask: ((id: string) => void) | undefined;
	/** The Bot has an accepted reply still running: the name line says so until the reply lands. */
	working: boolean;
	reply: { id: string; stop: () => void } | undefined;
	status?: ConversationBotSettings | undefined;
	onOpen?: (() => void) | undefined;
	inline?: boolean;
	avatarOnly?: boolean;
}) {
	const { t } = useTranslation();
	const taskLabel =
		tasks.length > 1
			? t("chat.agentStatus.inProgress", { count: tasks.length })
			: tasks[0]
				? shortTaskTitle(tasks[0].title)
				: undefined;
	const workingLabel = !inline
		? (taskLabel ?? statusText ?? (working ? t("chat.agentStatus.working") : undefined))
		: undefined;
	const ownChat = !inline && !!ownedAgent && !conversation.visit;
	const primary = ownChat && ownedAgent.isDefault;
	const action = useBotAction(conversation.id, activity, tasks.length > 1);
	const showWork = useContext(BotTabWork);
	const busy =
		ownChat && activity.visible && action !== "listening" && (!!activity.status || activity.run?.status === "running");
	useLayoutEffect(() => {
		if (!showWork || !busy) return;
		showWork(true);
		return () => showWork(false);
	}, [showWork, busy]);
	const taskButton = taskLabel && onOpenTask && !inline;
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
				"flex items-center gap-[var(--spacing-1)] rounded-[var(--radius-full)] select-none [-webkit-touch-callout:none] [touch-action:manipulation]",
				"min-w-0 max-w-full",
				!inline && !taskButton && "glass-control",
				taskButton && "shrink-0",
				onOpen && "cursor-pointer",
			)}
		>
			<span
				data-chat-agent-avatar
				title={title}
				className={cn(
					"relative flex shrink-0 rounded-[var(--radius-full)] p-[calc(var(--spacing-1)/2)]",
					avatarOnly ? "size-6" : inline ? "size-7" : "size-[var(--control-md)]",
				)}
			>
				<BotPresenceAvatar
					name={title}
					src={agent.avatarUrl}
					color={agent.avatarColor}
					action={action}
					size={avatarOnly ? 24 : inline ? 28 : 40}
				/>
			</span>
			{taskButton || avatarOnly ? null : workingLabel ? (
				<span data-chat-agent-task role="status" aria-label={workingLabel} title={workingLabel} className={caption}>
					<StatusText text={workingLabel} className="min-w-0" textClassName="truncate" />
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
				"flex min-w-0 items-center justify-center gap-[var(--spacing-1)]",
				avatarOnly ? "shrink-0" : inline && "max-w-[min(20vi,16em)]",
			)}
		>
			{status ? (
				<WebChatPopover label={label} statusText={workingLabel} trigger={trigger}>
					{status}
				</WebChatPopover>
			) : (
				trigger()
			)}
			{taskButton && <RunningTasks tasks={tasks} label={taskLabel} onOpen={onOpenTask} handlers={handlers} />}
			{menu && reply?.id === menu.replyId ? (
				<MessageMenu
					target={{ ...menu.point, items: [pauseReplyMenuItem(t("botStatus.pauseReply"), reply.stop)] }}
					onClose={() => setMenu(null)}
				/>
			) : null}
		</section>
	);
}

function RunningTasks({
	tasks,
	label,
	onOpen,
	handlers,
}: {
	tasks: ItemSummary[];
	label: string;
	onOpen: (id: string) => void;
	handlers: ReturnType<typeof useLongPress>["handlers"];
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [open, setOpen] = useState(false);
	return (
		<>
			<button
				type="button"
				aria-haspopup="dialog"
				data-chat-agent-task
				aria-expanded={open}
				className={cn(caption, "cursor-pointer select-none [touch-action:manipulation]")}
				onClick={() => setOpen(true)}
				{...handlers}
			>
				<span role="status" aria-label={label} className="min-w-0">
					<StatusText text={label} textClassName="truncate" />
				</span>
				<ChevronRight size={ICON_SIZE.sm} aria-hidden className="shrink-0 text-[var(--color-text-secondary)]" />
			</button>
			<Overlay
				open={open}
				mode={mode}
				onClose={() => setOpen(false)}
				mobilePresentation="sheet"
				title={t("chat.agentStatus.activeTasks")}
				closeLabel={t("app.close")}
			>
				<div className="flex flex-col px-[var(--spacing-4)] pb-[var(--spacing-4)]">
					{tasks.map((task) => (
						<button
							key={task.id}
							type="button"
							className="flex min-h-[var(--control-lg)] cursor-pointer items-center gap-[var(--spacing-2)] rounded-[var(--radius-control)] p-[var(--spacing-2)] text-start text-body hover:bg-[var(--color-bg-hover)]"
							onClick={() => {
								setOpen(false);
								onOpen(task.id);
							}}
						>
							<span className="min-w-0 flex-1 wrap-anywhere">{shortTaskTitle(task.title)}</span>
							<ChevronRight size={ICON_SIZE.sm} aria-hidden className="shrink-0 text-[var(--color-text-secondary)]" />
						</button>
					))}
				</div>
			</Overlay>
		</>
	);
}

export function ConversationAgentStatus({ text }: { text: string }) {
	return (
		<div role="status" className="max-w-full text-center text-caption text-[var(--color-text-secondary)]" title={text}>
			<StatusText text={text} textClassName="line-clamp-2 wrap-anywhere" wrap />
		</div>
	);
}

export type ConversationBotSettings = ChatPopoverContent;

type SettingsProps = HistoryProps & { onOpen: () => void; bot: boolean };
export function ConversationSettingsButton(props: SettingsProps) {
	return (
		<>
			{isPeopleConversation(props.conversation) && <HistoryControl {...props} search />}
			<HistoryControl {...props} />
		</>
	);
}

function HistoryControl({
	onOpen,
	bot,
	search = false,
	...history
}: SettingsProps & {
	search?: boolean;
}) {
	const { t } = useTranslation();

	const searchOnly = search || (bot && history.conversation.isPrimary);
	const resume = useRef<SearchReturn | null>(null);
	if (searchOnly)
		return (
			<SearchLauncher
				key={history.conversation.id}
				label={t("messages.searchHistory")}
				onCancel={() => {
					resume.current = null;
				}}
			>
				{({ close, compact, choose }) => (
					<ConversationActions
						{...history}
						close={close}
						compact={compact}
						resume={resume}
						onJump={(id, keyboard) => choose(() => history.onJump(id, keyboard))}
					/>
				)}
			</SearchLauncher>
		);
	const label = t(bot ? "messages.actions" : "chat.settings");
	const trigger = (anchor?: WebChatAnchor) => (
		<IconButton size="sm" aria-label={label} aria-haspopup="dialog" title={label} onClick={onOpen} {...anchor}>
			<Ellipsis size={ICON_SIZE.md} aria-hidden="true" />
		</IconButton>
	);
	if (!bot && !searchOnly) return trigger();
	return (
		<WebChatPopover key={history.conversation.id} label={label} trailing trigger={trigger}>
			{(close) => (
				<ConversationActions
					{...history}
					onJump={(id, keyboard) => {
						close();
						history.onJump(id, keyboard);
					}}
				/>
			)}
		</WebChatPopover>
	);
}
