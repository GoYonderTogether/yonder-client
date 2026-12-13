import type { Member } from "@yonder/protocol";
import { Avatar, UnreadBadge as CountBadge } from "@yonder/ui-components";
import { createContext } from "react";
import { useTranslation } from "react-i18next";
import { BotArt } from "../features/shared/bot-art.tsx";
import { botAvatarLook } from "../features/shared/bot-avatar-art.ts";

/** Only the selected phone conversation publishes its work indicator to the dock. */
export const BotTabWork = createContext<((working: boolean) => void) | undefined>(undefined);

export function BotTabAvatar({
	bot,
	listening,
	working,
	unreadCount,
	muted,
}: {
	bot: Pick<Member, "displayName" | "avatarUrl" | "avatarColor"> | undefined;
	listening: boolean;
	working: boolean;
	unreadCount: number | undefined;
	muted?: boolean | undefined;
}) {
	const look = botAvatarLook(bot?.avatarUrl);
	return (
		<span className="relative inline-flex" data-bot-tab-state={listening ? "listening" : working ? "working" : "idle"}>
			{look && look !== "classic" ? (
				<span className="bot-tab-avatar inline-flex size-6 shrink-0 overflow-hidden rounded-[var(--radius-control-sm)]">
					<BotArt look={look} />
				</span>
			) : (
				<Avatar
					name={bot?.displayName ?? ""}
					src={look ? undefined : bot?.avatarUrl}
					color={look ? undefined : bot?.avatarColor}
					kind="bot"
					size={24}
					className="bot-tab-avatar"
				/>
			)}
			{listening ? (
				<span
					aria-hidden
					className="absolute -bottom-[var(--spacing-hair)] -start-[var(--spacing-hair)] size-2 rounded-full bg-[var(--color-danger)] ring-2 ring-[var(--color-bg-base)]"
				/>
			) : working ? (
				<span
					aria-hidden
					className="absolute inset-0 rounded-[var(--radius-control-sm)] bg-[var(--color-on-media)]/20 motion-safe:animate-pulse"
				/>
			) : null}
			<span className="absolute -top-[var(--spacing-1)] -end-[var(--spacing-2)]">
				<UnreadBadge count={unreadCount} dot={Boolean(muted)} />
			</span>
		</span>
	);
}

export function UnreadBadge({
	count = 0,
	dot = false,
	muted = false,
}: {
	count?: number | undefined;
	dot?: boolean;
	muted?: boolean | undefined;
}) {
	const { t } = useTranslation();
	return <CountBadge count={count} dot={dot} muted={muted} label={t("messages.unread", { count })} />;
}
