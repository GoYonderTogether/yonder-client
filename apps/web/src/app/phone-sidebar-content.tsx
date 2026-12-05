import { conversationPeer } from "@yonder/chat-model";
import { Avatar, ListGroup, ListRow } from "@yonder/ui-components";
import { useBot, useContacts, useConversations, useItems, usePerson } from "@yonder/ui-data";
import { BOT_VISITS_PATH } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { CalendarClock, Inbox, ListChecks } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { aiConversations } from "../pages/people/people-model.ts";
import { UnreadBadge } from "../pages/unread-badge.tsx";
import { conversationPath } from "./conversation-path.ts";

const IN_PROGRESS_LIMIT = 5;

/**
 * What the phone's left sidebar holds (12 第三节): the owner's own Bots and incoming visits, the work
 * in progress, the way into the full task list and scheduled tasks, and the account at the foot.
 * Tasks have no tab on a phone, so this is the only way in.
 */
export function PhoneSidebarContent({
	close,
	go,
	onOpenMe,
	avatar,
	meLabel,
}: {
	close: () => void;
	go: (path: string) => void;
	onOpenMe: () => void;
	avatar: ReactNode;
	meLabel: string;
}) {
	const { t } = useTranslation();
	const person = usePerson();
	const bot = useBot();
	const contacts = useContacts();
	const conversations = useConversations();
	const items = useItems();
	const ctx = { personId: person?.id, bot, contacts: contacts.data?.items };
	const { main, others, visits } = aiConversations(conversations.data?.items, ctx);
	const own = [main, ...others].flatMap((conversation) => (conversation ? [conversation] : []));
	const running = useMemo(
		() =>
			(items.data?.pages.flatMap((page) => page.items) ?? [])
				.filter((item) => !item.archived && (item.state === "running" || item.state === "waiting_user"))
				.slice(0, IN_PROGRESS_LIMIT),
		[items.data],
	);
	const visitUnread = visits.reduce((sum, visit) => sum + visit.unreadCount, 0);
	const open = (path: string) => {
		close();
		go(path);
	};
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div className="flex min-h-0 flex-1 flex-col gap-[var(--spacing-4)] overflow-y-auto p-[var(--spacing-3)]">
				<ListGroup title={t("sidebar.bots")}>
					{own.map((conversation) => {
						const peer = conversationPeer(conversation, person?.id);
						return (
							<ListRow
								key={conversation.id}
								leading={
									<Avatar
										name={peer?.displayName ?? ""}
										src={peer?.avatarUrl}
										color={peer?.avatarColor}
										kind="bot"
										size={32}
									/>
								}
								title={peer?.displayName ?? ""}
								trailing={<UnreadBadge count={conversation.unreadCount} dot={Boolean(conversation.muted)} />}
								onClick={() => open(conversationPath(conversation, ctx))}
							/>
						);
					})}
					{visits.length > 0 ? (
						<ListRow
							leading={<Inbox size={ICON_SIZE.md} aria-hidden="true" />}
							title={t("visits.incoming")}
							trailing={<UnreadBadge count={visitUnread} muted />}
							onClick={() => open(BOT_VISITS_PATH)}
						/>
					) : null}
				</ListGroup>
				{running.length > 0 ? (
					<ListGroup title={t("sidebar.running")}>
						{running.map((item) => (
							<ListRow
								key={item.id}
								title={item.title}
								chevron
								onClick={() => open(`/tasks/${encodeURIComponent(item.id)}`)}
							/>
						))}
					</ListGroup>
				) : null}
				<ListGroup>
					<ListRow
						leading={<CalendarClock size={ICON_SIZE.md} aria-hidden="true" />}
						title={t("sidebar.scheduled")}
						chevron
						onClick={() => open("/tasks/scheduled")}
					/>
					<ListRow
						leading={<ListChecks size={ICON_SIZE.md} aria-hidden="true" />}
						title={t("sidebar.allTasks")}
						chevron
						onClick={() => open("/tasks")}
					/>
				</ListGroup>
			</div>
			<button
				type="button"
				onClick={() => {
					close();
					onOpenMe();
				}}
				className="flex shrink-0 cursor-pointer items-center gap-[var(--spacing-3)] border-t border-[var(--color-border-subtle)] px-[var(--spacing-4)] py-[var(--spacing-3)] pb-[calc(var(--spacing-3)+var(--safe-area-bottom,env(safe-area-inset-bottom)))] text-start text-body hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
			>
				{avatar}
				<span className="min-w-0 flex-1 truncate font-medium text-[var(--color-text-primary)]">
					{person?.displayName ?? meLabel}
				</span>
			</button>
		</div>
	);
}
