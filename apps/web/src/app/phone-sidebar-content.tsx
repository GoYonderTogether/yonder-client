import { conversationPeer } from "@yonder/chat-model";
import { Avatar, IconButton, ListGroup, ListRow } from "@yonder/ui-components";
import { useItems, usePerson, useUnreadItems } from "@yonder/ui-data";
import { PhoneSidebarFooter } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { CalendarClock, Clock3, ListChecks, LoaderCircle, X } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { BotSwitchLabel } from "../features/members/bots/bot-name.tsx";
import { UnreadBadge } from "../pages/unread-badge.tsx";
import { conversationPath } from "./conversation-path.ts";
import { useConversationGroups } from "./use-conversation-groups.ts";

const IN_PROGRESS_LIMIT = 5;

/**
 * What the phone's left sidebar holds (12 第三节): the owner's own Bots and incoming visits, the work
 * in progress, the way into the full task list and the watch tab, and the account at the foot.
 * Tasks have no tab on a phone, so this is the only way in.
 */
export function PhoneSidebarContent({
	close,
	activeConversationId,
	activeItemId,
	go,
	onOpenMe,
	avatar,
	meLabel,
}: {
	close: () => void;
	activeConversationId?: string | undefined;
	activeItemId?: string | null;
	go: (path: string) => void;
	onOpenMe: () => void;
	avatar: ReactNode;
	meLabel: string;
}) {
	const { t } = useTranslation();
	const person = usePerson();
	const { ctx, own } = useConversationGroups();
	const items = useItems();
	const { data: unreadItems } = useUnreadItems();
	let taskUnread = 0;
	for (const [id, count] of unreadItems ?? []) if (id !== activeItemId) taskUnread += count;
	const running = useMemo(
		() =>
			(items.data?.pages.flatMap((page) => page.items) ?? [])
				.filter((item) => !item.archived && (item.state === "running" || item.state === "waiting_user"))
				.slice(0, IN_PROGRESS_LIMIT),
		[items.data],
	);
	const open = (path: string) => {
		close();
		go(path);
	};
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<header className="glass-actions flex h-[var(--titlebar-height)] shrink-0 items-center justify-between ps-[var(--spacing-5)] pe-[var(--spacing-3)]">
				<h2 className="min-w-0 truncate text-h3 font-semibold text-[var(--color-text-primary)]">{t("sidebar.bots")}</h2>
				<IconButton size="sm" aria-label={t("app.close")} onClick={close}>
					<X className="size-[var(--icon-lg)]" strokeWidth="var(--icon-stroke)" aria-hidden />
				</IconButton>
			</header>
			<div className="flex min-h-0 flex-1 flex-col gap-[var(--spacing-4)] touch-pan-y overflow-y-auto overscroll-contain p-[var(--spacing-3)]">
				<ListGroup appearance="plain">
					{own.map((conversation) => {
						const peer = conversationPeer(conversation, person?.id);
						return (
							<ListRow
								key={conversation.id}
								selected={conversation.id === activeConversationId}
								leading={
									<Avatar
										name={peer?.displayName ?? ""}
										src={peer?.avatarUrl}
										color={peer?.avatarColor}
										kind="bot"
										size={32}
									/>
								}
								title={<BotSwitchLabel name={peer?.displayName ?? ""} primary={conversation.isPrimary} />}
								trailing={
									conversation.id === activeConversationId ? null : (
										<UnreadBadge count={conversation.unreadCount} dot={Boolean(conversation.muted)} />
									)
								}
								onClick={() => open(conversationPath(conversation, ctx))}
							/>
						);
					})}
				</ListGroup>
				{running.length > 0 ? (
					<ListGroup appearance="plain" title={t("sidebar.running")}>
						{running.map((item) => (
							<ListRow
								key={item.id}
								selected={item.id === activeItemId}
								leading={
									item.state === "running" ? (
										<LoaderCircle
											size={ICON_SIZE.md}
											aria-hidden="true"
											className="text-[var(--color-text-tertiary)] motion-safe:animate-spin"
										/>
									) : (
										<Clock3 size={ICON_SIZE.md} aria-hidden="true" className="text-[var(--color-accent-text)]" />
									)
								}
								title={item.title}
								trailing={<UnreadBadge count={item.id === activeItemId ? 0 : unreadItems?.get(item.id)} />}
								chevron
								onClick={() => open(`/tasks/${encodeURIComponent(item.id)}`)}
							/>
						))}
					</ListGroup>
				) : null}
				<ListGroup appearance="plain">
					<ListRow
						leading={<CalendarClock size={ICON_SIZE.md} aria-hidden="true" />}
						title={t("sidebar.watches")}
						chevron
						onClick={() => open("/tasks/scheduled")}
					/>
					<ListRow
						leading={<ListChecks size={ICON_SIZE.md} aria-hidden="true" />}
						title={t("sidebar.allTasks")}
						trailing={<UnreadBadge count={taskUnread} />}
						chevron
						onClick={() => open("/tasks")}
					/>
				</ListGroup>
			</div>
			<PhoneSidebarFooter
				avatar={avatar}
				name={person?.displayName ?? meLabel}
				onOpen={() => {
					close();
					onOpenMe();
				}}
			/>
		</div>
	);
}
