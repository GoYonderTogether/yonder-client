import { conversationPeer } from "@yonder/chat-model";
import type { Conversation } from "@yonder/protocol";
import { Avatar, MENU_ITEM, MenuSurface } from "@yonder/ui-components";
import { useBot, useContacts, useConversations, usePerson } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, Inbox, Settings2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { conversationPath } from "../../app/conversation-path.ts";
import { aiConversations } from "../people/people-model.ts";
import { UnreadBadge } from "../unread-badge.tsx";

/**
 * The AI page's top-left control (12 第三节): the Bot being talked to, and a card with the owner's
 * own Bots, the incoming visits and the way to manage them. The card is the only place on a computer
 * where the Bots are listed; the phone has the same list in its sidebar.
 */
export function BotSwitcher({
	current,
	visitsOpen,
	onOpen,
}: {
	current: Conversation | undefined;
	visitsOpen: boolean;
	onOpen: (path: string) => void;
}) {
	const { t } = useTranslation();
	const person = usePerson();
	const bot = useBot();
	const contacts = useContacts();
	const conversations = useConversations();
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const id = useId();
	const ctx = { personId: person?.id, bot, contacts: contacts.data?.items };
	const { main, others, visits } = aiConversations(conversations.data?.items, ctx);
	const own = [main, ...others].flatMap((conversation) => (conversation ? [conversation] : []));
	const peerOf = (conversation: Conversation) => conversationPeer(conversation, person?.id);
	const shown =
		current && !visitsOpen ? peerOf(current) : peerOf(main ?? current ?? own[0] ?? ({ members: [] } as never));
	const visitUnread = visits.reduce((sum, visit) => sum + visit.unreadCount, 0);
	const ownUnread = own.reduce(
		(sum, conversation) => sum + (conversation === current ? 0 : conversation.unreadCount),
		0,
	);

	useEffect(() => {
		if (!open) return;
		const outside = (event: Event) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false);
		};
		const onEscape = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			setOpen(false);
		};
		document.addEventListener("pointerdown", outside);
		document.addEventListener("keydown", onEscape, true);
		return () => {
			document.removeEventListener("pointerdown", outside);
			document.removeEventListener("keydown", onEscape, true);
		};
	}, [open]);
	const go = (path: string) => {
		setOpen(false);
		onOpen(path);
	};
	const name = visitsOpen ? t("visits.incoming") : (shown?.displayName ?? t("nav.ai"));
	return (
		<div ref={root} className="relative">
			<button
				type="button"
				data-bot-switcher
				aria-haspopup="menu"
				aria-expanded={open}
				aria-controls={open ? id : undefined}
				onClick={() => setOpen((value) => !value)}
				className="flex h-[var(--control-md)] max-w-[16rem] cursor-pointer items-center gap-[var(--spacing-2)] rounded-[var(--radius-full)] ps-[var(--spacing-1)] pe-[var(--spacing-3)] text-body font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
			>
				{visitsOpen ? (
					<Inbox size={ICON_SIZE.md} aria-hidden="true" className="mx-[var(--spacing-1)]" />
				) : (
					<Avatar
						name={shown?.displayName ?? ""}
						src={shown?.avatarUrl}
						color={shown?.avatarColor}
						kind="bot"
						size={28}
					/>
				)}
				<span className="truncate">{name}</span>
				{ownUnread + (visitsOpen ? 0 : visitUnread) > 0 ? (
					<span
						aria-hidden="true"
						className="size-[var(--spacing-2)] shrink-0 rounded-[var(--radius-full)] bg-[var(--color-danger)]"
					/>
				) : null}
				<ChevronDown size={ICON_SIZE.sm} aria-hidden="true" className="shrink-0 text-[var(--color-text-tertiary)]" />
			</button>
			{open ? (
				<MenuSurface id={id} role="menu" aria-label={t("ai.switchBot")} className="min-w-[16rem]">
					{own.map((conversation) => {
						const peer = peerOf(conversation);
						return (
							<button
								key={conversation.id}
								type="button"
								role="menuitemradio"
								aria-checked={!visitsOpen && conversation.id === current?.id}
								className={MENU_ITEM}
								onClick={() => go(conversationPath(conversation, ctx))}
							>
								<Avatar
									name={peer?.displayName ?? ""}
									src={peer?.avatarUrl}
									color={peer?.avatarColor}
									kind="bot"
									size={28}
								/>
								<span className="min-w-0 flex-1 truncate">{peer?.displayName}</span>
								<UnreadBadge count={conversation.unreadCount} dot={Boolean(conversation.muted)} />
							</button>
						);
					})}
					{visits.length > 0 ? (
						<button type="button" role="menuitem" className={MENU_ITEM} onClick={() => go("/ai/visits")}>
							<Inbox size={ICON_SIZE.md} aria-hidden="true" className="mx-[var(--spacing-1)] shrink-0" />
							<span className="min-w-0 flex-1 truncate">{t("visits.incoming")}</span>
							<span className="text-caption text-[var(--color-text-secondary)]">{visits.length}</span>
							<UnreadBadge count={visitUnread} muted />
						</button>
					) : null}
					<button type="button" role="menuitem" className={MENU_ITEM} onClick={() => go("/me/bots")}>
						<Settings2 size={ICON_SIZE.md} aria-hidden="true" className="mx-[var(--spacing-1)] shrink-0" />
						<span className="min-w-0 flex-1 truncate">{t("ai.manageBots")}</span>
					</button>
				</MenuSurface>
			) : null}
		</div>
	);
}
