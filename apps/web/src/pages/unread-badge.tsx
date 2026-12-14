import type { Member } from "@yonder/protocol";
import { Avatar, UnreadBadge as CountBadge, cn } from "@yonder/ui-components";
import { createContext } from "react";
import { useTranslation } from "react-i18next";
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
	const classic = botAvatarLook(bot?.avatarUrl) === "classic";
	return (
		<span className="relative inline-flex" data-bot-tab-state={listening ? "listening" : working ? "working" : "idle"}>
			<Avatar
				name={bot?.displayName ?? ""}
				src={classic ? undefined : bot?.avatarUrl}
				color={classic ? undefined : bot?.avatarColor}
				kind="bot"
				size={24}
				className="bot-tab-avatar"
			/>
			{(listening || working) && (
				<span
					aria-hidden
					className={cn(
						"absolute -bottom-[var(--spacing-hair)] -start-[var(--spacing-hair)] size-2 rounded-full ring-2 ring-[var(--color-bg-base)]",
						listening ? "bg-[var(--color-danger)]" : "bg-[var(--color-accent)]",
					)}
				/>
			)}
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
