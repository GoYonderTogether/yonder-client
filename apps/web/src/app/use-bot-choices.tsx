import { conversationPeer, ownedBotFor } from "@yonder/chat-model";
import { type LayoutMode, Overlay } from "@yonder/ui-shell";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { BotForm } from "../features/members/index.ts";
import { AI_PATH, conversationPath } from "./conversation-path.ts";
import type { ConversationGroups } from "./use-conversation-groups.ts";

export interface BotChoice {
	id: string;
	name: string;
	avatarUrl: string | null;
	avatarColor: string | null;
	unread: number;
	muted: boolean;
	primary: boolean;
	remark: string;
	path: string;
}

const Choices = createContext<{
	choices: BotChoice[];
	open: (botId: string) => void;
	create: () => void;
}>({ choices: [], open: () => {}, create: () => {} });

export function useBotChoices() {
	return useContext(Choices);
}

/** Keep the creation form mounted outside both transient pickers. */
export function BotChoicesProvider({
	mode,
	children,
	groups,
}: {
	mode: LayoutMode;
	children: ReactNode;
	groups: ConversationGroups;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const { ctx, own } = groups;
	const location = useLocation();
	const creating = Boolean(location.state?.createBot);
	const actions = useMemo(() => {
		const choices = own.flatMap<BotChoice>((chat) => {
			if (chat.visit || chat.closedReason || chat.hiddenFromMessages) return [];
			const peer = conversationPeer(chat, ctx.personId);
			if (peer?.kind !== "bot") return [];
			const bot = ownedBotFor(peer.memberId, ctx.personId, ctx.bot ?? undefined, ctx.contacts);
			return [
				{
					id: peer.memberId,
					name: peer.displayName,
					avatarUrl: peer.avatarUrl,
					avatarColor: peer.avatarColor ?? null,
					unread: chat.unreadCount ?? 0,
					muted: Boolean(chat.muted),
					primary: Boolean(chat.isPrimary || bot?.isDefault),
					remark: bot?.botRoleLabel?.trim() ?? "",
					path: conversationPath(chat, ctx),
				},
			];
		});
		return {
			choices,
			open: (id: string) => {
				const choice = choices.find((bot) => bot.id === id);
				if (choice) void navigate(choice.path, { replace: true });
			},
			// Reuse the picker’s temporary Back entry so closing the form returns to chat.
			create: () =>
				void navigate(location, {
					replace: Boolean(history.state?.attachmentPreview),
					state: { ...location.state, createBot: true },
				}),
		};
	}, [ctx, own, navigate, location]);
	return (
		<Choices value={actions}>
			{children}
			<Overlay
				open={creating}
				onClose={() => void navigate(-1)}
				mode={mode}
				title={t("chatActions.createBot")}
				closeLabel={t("app.close")}
			>
				<BotForm
					mode="create"
					onCreated={(id) => {
						void navigate(`${AI_PATH}/${encodeURIComponent(id)}`, { replace: true });
					}}
				/>
			</Overlay>
		</Choices>
	);
}
