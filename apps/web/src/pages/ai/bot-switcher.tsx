import { conversationPeer, ownedBotFor } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { Avatar, Menu } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, Inbox, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { conversationPath } from "../../app/conversation-path.ts";
import { useConversationGroups } from "../../app/use-conversation-groups.ts";
import { UnreadBadge } from "../unread-badge.tsx";
import "../conversation-agent-header.css";

const VISITS = "visits";
const MANAGE = "manage";

/**
 * The AI page's top-left control (12 第三节): the Bot being talked to, and a card with the owner's
 * own Bots, the incoming visits and the way to manage them. The card is the only place on a computer
 * where the Bots are listed; the phone has the same list in its sidebar.
 */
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
	const shown = peerOf(current && !visitsOpen ? current : (main ?? current ?? own[0] ?? ({ members: [] } as never)));
	const botLabel = visitsOpen ? t("visits.incoming") : (shown?.displayName ?? t("nav.ai"));
	const unread = own.reduce(
		(sum, conversation) => sum + (conversation.id === activeId ? 0 : conversation.unreadCount),
		0,
	);
	const items = [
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
		if (id === VISITS) onOpen("/ai/visits");
		else if (id === MANAGE) onOpen("/me/bots");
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
			surfaceClassName="pointer-events-auto max-h-[min(60dvh,24rem)] overflow-y-auto overscroll-contain"
			trigger={(props) => (
				<button
					{...props}
					type="button"
					aria-label={botLabel}
					title={botLabel}
					data-bot-switcher
					className="flex h-[var(--control-md)] min-w-0 max-w-[var(--width-menu)] cursor-pointer items-center gap-[var(--spacing-2)] rounded-[var(--radius-full)] ps-[var(--spacing-1)] pe-[var(--spacing-3)] text-body font-medium text-[var(--color-text-primary)]  focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
				>
					{visitsOpen ? (
						<Inbox size={ICON_SIZE.md} aria-hidden="true" className="icon-scaled mx-[var(--spacing-1)] shrink-0" />
					) : (
						<Avatar
							name={shown?.displayName ?? ""}
							src={shown?.avatarUrl}
							color={shown?.avatarColor}
							kind="bot"
							size={28}
							className="shrink-0"
						/>
					)}
					<span data-bot-switcher-label className="min-w-0 truncate">
						{visitsOpen ? t("visits.incoming") : (shown?.displayName ?? t("nav.ai"))}
					</span>
					<span data-bot-switcher-badge className="contents">
						<UnreadBadge count={unread} dot />
					</span>
					<ChevronDown
						data-bot-switcher-chevron
						size={ICON_SIZE.sm}
						aria-hidden="true"
						className="icon-scaled shrink-0 text-[var(--color-text-tertiary)]"
					/>
				</button>
			)}
		/>
	);
}
