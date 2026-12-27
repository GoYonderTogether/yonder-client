import { botAvatarLook } from "@yonder/chat-model";
import { Avatar, type AvatarSize } from "@yonder/ui-components";
import type { CSSProperties } from "react";
import { type BotAction, BotMotion } from "./bot-motion.tsx";

/** Fill the header's avatar slot. Uploaded pictures keep their own artwork. */
export function BotPresenceAvatar({
	name,
	src,
	color,
	size,
	action = "idle",
}: {
	name: string;
	src?: string | null | undefined;
	color?: string | null | undefined;
	size: AvatarSize;
	action?: BotAction;
}) {
	const classic = botAvatarLook(src) === "classic";
	if (src && !classic) {
		return (
			<Avatar
				name={name}
				src={src}
				color={color}
				kind="bot"
				size={size}
				className="size-full! rounded-[var(--radius-full)]!"
			/>
		);
	}
	if (!classic && color && /^[1-6]$/.test(color)) {
		return (
			<span
				className="flex size-full"
				style={
					{
						"--color-avatar-bot-bg": `var(--color-avatar-${color}-bg)`,
						"--color-avatar-bot-fg": `var(--color-avatar-${color}-fg)`,
					} as CSSProperties
				}
			>
				<BotMotion action={action} />
			</span>
		);
	}
	return <BotMotion action={action} />;
}
