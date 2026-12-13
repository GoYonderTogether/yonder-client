import { conversationPeer, ownedBotFor } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import type { MenuItem } from "@yonder/ui-components";
import { Avatar, IconButton, Menu } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Menu as MenuIcon, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { conversationPath } from "../../app/conversation-path.ts";
import { useConversationGroups } from "../../app/use-conversation-groups.ts";
import { UnreadBadge } from "../unread-badge.tsx";

const MANAGE = "manage";

export function BotSwitcher({
	current,
	readActive,
	visitsOpen,
	onOpen,
}: {
	current: Conversation | undefined;
	readActive: boolean;
	visitsOpen: boolean;
	onOpen: (path: string) => void;
}) {
	const { t } = useTranslation();
	const person = usePerson();
	const activeId = readActive && !visitsOpen ? current?.id : undefined;
	const { ctx, main, own } = useConversationGroups();
	const peerOf = (conversation: Conversation) => conversationPeer(conversation, person?.id);
	const shownChat = visitsOpen ? undefined : (current ?? main ?? own[0]);
	const shown = shownChat && peerOf(shownChat);
	const botLabel = visitsOpen ? t("visits.incoming") : (shown?.displayName ?? t("nav.ai"));
	const unread = own.reduce(
		(sum, conversation) => sum + (conversation.id === activeId ? 0 : conversation.unreadCount),
		0,
	);
	const items: MenuItem[] = [
		...own.map((conversation) => {
			const peer = peerOf(conversation);
			const name = peer?.displayName ?? "";
			const remark = peer
				? ownedBotFor(peer.memberId, person?.id, ctx.bot ?? undefined, ctx.contacts)?.botRoleLabel?.trim()
				: undefined;
			return {
				id: conversation.id,
				label: remark ? `${name} ${remark}` : name,
				...(remark
					? {
							labelContent: (
								<span className="flex min-w-0 items-center gap-[var(--spacing-1)]">
									<span className="min-w-0 max-w-1/2 shrink-0 truncate" title={name}>
										{name}
									</span>{" "}
									<span
										data-bot-switcher-remark
										title={remark}
										className="min-w-0 truncate border-s border-[var(--color-border-default)] ps-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]"
									>
										{remark}
									</span>
								</span>
							),
						}
					: {}),
				checked: !visitsOpen && conversation.id === current?.id,
				leading: (
					<Avatar name={peer?.displayName ?? ""} src={peer?.avatarUrl} color={peer?.avatarColor} kind="bot" size={32} />
				),
				trailing:
					conversation.id === activeId ? null : (
						<UnreadBadge count={conversation.unreadCount} dot={Boolean(conversation.muted)} />
					),
			};
		}),
		{ id: MANAGE, label: t("ai.manageBots"), icon: <Settings2 size={ICON_SIZE.md} /> },
	];
	const select = (id: string) => {
		if (id === MANAGE) onOpen("/me/bots");
		else {
			const conversation = own.find((item) => item.id === id);
			if (conversation) onOpen(conversationPath(conversation, ctx));
		}
	};
	return (
		<Menu
			label={t("ai.switchBot")}
			items={items}
			onSelect={select}
			align="start"
			wide
			surface="solid"
			className="min-w-0"
			surfaceClassName="pointer-events-auto max-h-[min(60dvh,24rem)] overflow-y-auto overscroll-contain [&_[aria-checked=true]]:bg-[var(--color-bg-selected)]"
			trigger={(props) => (
				<IconButton
					{...props}
					size="sm"
					data-bot-switcher
					aria-label={t("ai.switchBot")}
					title={`${t("ai.switchBot")} · ${botLabel}`}
				>
					<MenuIcon aria-hidden="true" size={ICON_SIZE.md} />
					<span className="absolute top-0 end-0">
						<UnreadBadge count={unread} dot />
					</span>
				</IconButton>
			)}
		/>
	);
}
