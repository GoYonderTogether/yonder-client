import { useId, useMemo } from "react";
import bear from "./bot-art/bear.svg?raw";
import cat from "./bot-art/cat.svg?raw";
import forest from "./bot-art/forest.svg?raw";
import ghost from "./bot-art/ghost.svg?raw";
import glass from "./bot-art/glass.svg?raw";
import origami from "./bot-art/origami.svg?raw";
import star from "./bot-art/star.svg?raw";
import sunset from "./bot-art/sunset.svg?raw";
import "./bot-art.css";

const portraits = { cat, bear, star, ghost, sunset, forest, origami, glass } as const;
export type BotArtLook = keyof typeof portraits;
export const BOT_ART_LOOKS = Object.keys(portraits) as readonly BotArtLook[];

type Props = {
	look: BotArtLook;
	/** Omit on thumbnails, menus and navigation to draw only the resting portrait. */
	action?: "idle" | "working" | "listening" | "typing" | "waiting" | "done" | undefined;
};

export function BotArt({ look, action }: Props) {
	const id = useId();
	// Keep the same SVG nodes for pose changes and give each portrait its own gradient IDs.
	const art = useMemo(() => {
		const svg = portraits[look];
		return { __html: svg.slice(svg.indexOf(">") + 1, svg.lastIndexOf("</svg>")).replaceAll("portrait-", `${id}-`) };
	}, [look, id]);
	return (
		<svg
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 100 100"
			width="100%"
			height="100%"
			aria-hidden="true"
			strokeLinejoin="round"
			strokeLinecap="round"
			className="bot-art"
			data-avatar-fallback="true"
			data-bot-look={look}
			data-bot-action={action}
			data-bot-presence={action && (action === "idle" || action === "done" ? "idle" : "working")}
			// biome-ignore lint/security/noDangerouslySetInnerHtml: only bundled artwork and React's useId, never user content.
			dangerouslySetInnerHTML={art}
		/>
	);
}
