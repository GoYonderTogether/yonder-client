import { conversationPeer } from "@yonder/chat-model";
import { Avatar, ListGroup, ListRow } from "@yonder/ui-components";
import { useItems, usePerson } from "@yonder/ui-data";
import { BOT_VISITS_PATH, PhoneSidebarFooter } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { CalendarClock, Clock3, Inbox, ListChecks, LoaderCircle } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { UnreadBadge } from "../pages/unread-badge.tsx";
import { conversationPath } from "./conversation-path.ts";
import { useConversationGroups } from "./use-conversation-groups.ts";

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
	const { ctx, own, visits } = useConversationGroups();
	const items = useItems();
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
