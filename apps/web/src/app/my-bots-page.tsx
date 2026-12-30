import { conversationPeer } from "@yonder/chat-model";
import { IconButton } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { SettingsFrame } from "../features/me/views/settings-frame.tsx";
import { BotForm, BotList } from "../features/members/index.ts";
import { UnreadBadge } from "../pages/unread-badge.tsx";
import { conversationPath } from "./conversation-path.ts";
import { useConversationGroups } from "./use-conversation-groups.ts";
import type { PageNavigationState } from "./use-page-navigation.ts";

export function MyBotsPage({ onOpen }: { onOpen: (botId: string) => void }) {
	const { ctx, own } = useConversationGroups();
	const currentPath = (useLocation().state as PageNavigationState | null)?.tabLocation?.split(/[?#]/)[0];
	const chats = new Map(own.map((chat) => [conversationPeer(chat, ctx.personId)?.memberId, chat]));
	const current = own.find((chat) => conversationPath(chat, ctx) === currentPath);

	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [creating, setCreating] = useState(false);
	const label = t("chatActions.createBot");
	const close = () => setCreating(false);

	return (
		<SettingsFrame
			section="bots"
			title={<h1 className="truncate">{t("bots.myBots")}</h1>}
			action={
				<IconButton size="sm" aria-label={label} title={label} onClick={() => setCreating(true)}>
					<Plus size={ICON_SIZE.md} aria-hidden="true" />
				</IconButton>
			}
		>
			<BotList
				onOpen={onOpen}
				main={ctx.bot ?? undefined}
				current={current && conversationPeer(current, ctx.personId)?.memberId}
				trailing={(bot) => {
					const chat = chats.get(bot.id);
					if (own.length < 2 || !chat || chat.closedReason || chat === current || !chat.unreadCount) return null;
					return <UnreadBadge count={chat.unreadCount} dot={Boolean(chat.muted)} />;
				}}
			/>
			<Overlay open={creating} title={label} closeLabel={t("app.close")} mode={mode} onClose={close}>
				<BotForm mode="create" onCreated={close} />
			</Overlay>
		</SettingsFrame>
	);
}
