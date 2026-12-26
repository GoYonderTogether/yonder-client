import { Image, Text, View } from "@tarojs/components";
import { botAvatarLook, botBubblePath, botFacePaths, firstCharacter, tintFor } from "@yonder/chat-model";
import { useAvatarPath } from "../../components/remote-avatar";
import { useVisibleImage } from "../../components/visible-image";

const face = botFacePaths(1);
function mask(paths: string) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${paths}</svg>`;
	const maskImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
	return { maskImage, WebkitMaskImage: maskImage };
}
const shell = mask(`<path d="${botBubblePath}"/>`);
const eyes = mask(`<g transform="${face.transform}"><path d="${face.left}"/><path d="${face.right}"/></g>`);

export function ChatAvatar({
	name,
	kind,
	src,
	color,
	size = 32,
}: {
	name: string;
	kind: "person" | "bot";
	src?: string | null;
	color?: string | null;
	size?: number;
}) {
	const classic = kind === "bot" && botAvatarLook(src) === "classic";
	const photo = classic ? undefined : src;
	const { id, visible } = useVisibleImage(Boolean(photo));
	const path = useAvatarPath(photo, visible);
	const bubble = kind === "bot" && !path;
	const tint =
		!classic && color && /^[1-6]$/.test(color)
			? { background: `var(--color-avatar-${color}-bg)`, foreground: `var(--color-avatar-${color}-fg)` }
			: kind === "bot"
				? { background: "var(--color-avatar-bot-bg)", foreground: "var(--color-avatar-bot-fg)" }
				: tintFor(name);
	return (
		<View
			id={id}
			className={`mini-chat-avatar mini-chat-avatar-${kind}`}
			style={{
				width: `${size}px`,
				height: `${size}px`,
				backgroundColor: tint.background,
				color: tint.foreground,
				...(bubble ? { ...shell, borderRadius: 0 } : {}),
			}}
		>
			{path ? (
				<Image className="mini-chat-avatar-image" src={path} mode="aspectFill" />
			) : kind === "bot" ? (
				<View className="mini-chat-avatar-bot-face" style={{ backgroundColor: tint.foreground, ...eyes }} />
			) : (
				<Text className="mini-chat-avatar-initial">{firstCharacter(name)}</Text>
			)}
		</View>
	);
}
