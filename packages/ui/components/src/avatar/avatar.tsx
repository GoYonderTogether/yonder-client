import { botAvatarLook, firstCharacter, tintFor } from "@yonder/chat-model";
import { type ComponentType, createContext, type ImgHTMLAttributes, useContext, useState } from "react";
import { cn } from "../cn.ts";
import { BotFace, type BotFaceId } from "./bot-face.tsx";
import { personPreset } from "./person-presets.ts";
import "./avatar.css";

export const AvatarImage = createContext<"img" | ComponentType<ImgHTMLAttributes<HTMLImageElement>>>("img");

export type AvatarSize = 16 | 24 | 28 | 32 | 36 | 40 | 48 | 64 | 80;

export interface AvatarProps {
	/** The person's or Bot's display name; people fall back to its first character. */
	name: string;
	/** Internal member identifier only. External contacts and anonymous cards keep initials. */
	memberId?: string | undefined;
	/** Content-addressed URL; when it changes, the cache is bypassed because the URL changed. */
	src?: string | null | undefined;
	size?: AvatarSize;
	/** Bot pictures are rounded squares. Built-in Bot faces have their own silhouette. */
	kind?: "person" | "bot" | undefined;
	/** Which default face a Bot without a picture shows; the main Bot is 1. */
	face?: BotFaceId | undefined;
	/** Only the active conversation should bring its default face to life. */
	presence?: "idle" | "working" | undefined;
	color?: string | null | undefined;
	/** Adds a ring, used when the avatar is the trigger for a menu. */
	interactive?: boolean | undefined;
	className?: string;
}

const PIXELS: Record<AvatarSize, string> = {
	16: "size-4 text-[length:var(--text-avatar-sm)]",
	24: "size-6 text-[length:var(--text-avatar-md)]",
	28: "size-7 text-micro",
	32: "size-8 text-caption",
	36: "size-9 text-caption",
	40: "size-10 text-body",
	48: "size-12 text-h3",
	64: "size-16 text-h2",
	80: "size-20 text-h1",
};

/**
 * A person or a Bot. Until its image loads, a person shows their initial and a Bot shows its face.
 */
export function Avatar(props: AvatarProps) {
	const classic = props.kind === "bot" && botAvatarLook(props.src) === "classic";
	const preset = props.kind !== "bot" && !props.src && props.memberId ? personPreset(props.memberId) : undefined;
	const src = classic ? undefined : props.src || preset;
	return <AvatarSurface key={src ?? ""} {...props} src={src} color={classic ? undefined : props.color} />;
}

function AvatarSurface({
	name,
	src,
	size = 32,
	kind = "person",
	face = 1,
	presence,
	color,
	interactive = false,
	className,
}: AvatarProps) {
	const Image = useContext(AvatarImage);
	const [loaded, setLoaded] = useState(false);
	const initial = firstCharacter(name);
	const bubble = kind === "bot" && !loaded;
	const tint =
		color && /^[1-6]$/.test(color)
			? { background: `var(--color-avatar-${color}-bg)`, foreground: `var(--color-avatar-${color}-fg)` }
			: kind === "bot"
				? { background: "var(--color-avatar-bot-bg)", foreground: "var(--color-avatar-bot-fg)" }
				: tintFor(name);
	return (
		<span
			className={cn(
				"relative inline-flex shrink-0 items-center justify-center",
				!bubble && "overflow-hidden",
				kind === "bot" ? "rounded-[var(--radius-avatar-bot)]" : "rounded-full",
				"select-none font-semibold",
				PIXELS[size],
				interactive &&
					"ring-2 ring-transparent transition-shadow duration-[var(--duration-fast)] hover:ring-[var(--color-border-strong)]",
				className,
			)}
			style={loaded ? undefined : { backgroundColor: bubble ? undefined : tint.background, color: tint.foreground }}
			aria-hidden="true"
			data-avatar-fallback={loaded ? undefined : "true"}
			data-compact-portrait={bubble && !src && !presence ? "" : undefined}
			data-bot-presence={kind === "bot" && face === 1 && !src ? presence : undefined}
		>
			{!loaded && (kind === "bot" ? <BotFace id={face} background={tint.background} /> : initial)}
			{src ? (
				<Image
					src={src}
					alt=""
					className={cn("absolute inset-0 size-full object-cover", !loaded && "opacity-0")}
					loading="lazy"
					decoding="async"
					draggable={false}
					onLoad={() => setLoaded(true)}
					onError={() => setLoaded(false)}
				/>
			) : null}
		</span>
	);
}
