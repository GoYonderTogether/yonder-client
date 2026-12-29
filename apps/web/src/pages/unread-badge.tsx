import type { Member } from "@yonder/protocol";
import { Avatar, UnreadBadge as CountBadge } from "@yonder/ui-components";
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
	const standard = classic || (!bot?.avatarUrl && !/^[1-6]$/.test(bot?.avatarColor ?? ""));
	const mark = listening ? "M3 6v4m5-7v10m5-8v6" : "M8 1C9 6 10 7 15 8C10 9 9 10 8 15C7 10 6 9 1 8C6 7 7 6 8 1Z";
	return (
		<span className="relative inline-flex" data-bot-tab-state={listening ? "listening" : working ? "working" : "idle"}>
			<Avatar
				name={bot?.displayName ?? ""}
				src={classic ? undefined : bot?.avatarUrl}
				color={classic ? undefined : bot?.avatarColor}
				kind="bot"
				size={24}
				className={standard ? "bot-tab-avatar bot-tab-classic" : "bot-tab-avatar"}
			/>
			{(listening || working) && (
				<svg
					aria-hidden
					className="absolute -bottom-1 -start-1 size-3 overflow-visible"
					viewBox="0 0 16 16"
					strokeLinecap="round"
					strokeLinejoin="round"
				>
					<path d={mark} stroke="var(--color-bg-base)" strokeWidth={listening ? 7 : 4} fill="var(--color-bg-base)" />
					<path
						d={mark}
						className="motion-safe:animate-pulse"
						fill={listening ? "none" : "var(--color-warning)"}
						stroke={listening ? "var(--color-danger)" : "none"}
						strokeWidth="3"
					/>
				</svg>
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
