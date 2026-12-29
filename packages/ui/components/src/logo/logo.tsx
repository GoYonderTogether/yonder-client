import { botBubblePath, botFacePaths } from "@yonder/chat-model";
import { useId } from "react";
import { BotFace } from "../avatar/bot-face.tsx";

export interface LogoProps {
	size: number;
	title?: string;
	fit?: "canvas" | "text";
}

const eyes = botFacePaths(1);

export function Logo({ size, title, fit = "canvas" }: LogoProps) {
	const mask = useId();
	const side = fit === "text" || size <= 34 ? 76 : 88;
	return (
		<svg
			width={size}
			height={size}
			viewBox={`${32.5 - side / 2} ${32 - side / 2} ${side} ${side}`}
			role={title ? "img" : undefined}
			aria-label={title}
			aria-hidden={title ? undefined : true}
		>
			<defs>
				<mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
					<rect width="64" height="64" fill="white" />
					<path transform={eyes.transform} d={eyes.left + eyes.right} fill="black" />
				</mask>
			</defs>
			<path d={botBubblePath} fill="currentColor" mask={`url(#${mask})`} />
		</svg>
	);
}

/** The launcher's default bubble fills 61% of the visible tile. */
export function AppIcon({ size, title }: { size: number; title?: string }) {
	return (
		<span
			className="inline-flex shrink-0 rounded-[var(--radius-app-icon)] bg-[var(--color-app-icon-bg)] text-[var(--color-app-icon-bg)]"
			style={{ width: size, height: size, padding: size * 0.185 }}
			role="img"
			aria-label={title}
			aria-hidden={title ? undefined : true}
		>
			<BotFace background="var(--color-app-icon-fg)" />
		</span>
	);
}
