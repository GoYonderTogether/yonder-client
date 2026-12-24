import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useObjectUrl } from "../lib/use-object-url.ts";
import ack from "./reactions/ack.svg?raw";
import cheer from "./reactions/cheer.svg?raw";
import laugh from "./reactions/laugh.svg?raw";
import love from "./reactions/love.svg?raw";
import wow from "./reactions/wow.svg?raw";
import "./message-reaction.css";

// Only shipped artwork enters these URLs. Removing the animation stylesheet leaves the final pose.
function artwork(name: "ack" | "cheer" | "laugh" | "love" | "wow", svg: string) {
	const still = svg.replace(/<style>[\s\S]*?<\/style>/, "");
	return { name, svg, src: `data:image/svg+xml,${encodeURIComponent(still)}` };
}

const faces = new Map([
	["👍", artwork("ack", ack)],
	["❤️", artwork("love", love)],
	["😄", artwork("laugh", laugh)],
	["😮", artwork("wow", wow)],
	["💪", artwork("cheer", cheer)],
]);

export function MessageReaction({ value }: { value: string | undefined }) {
	// A mount, including a remount after scrolling, is history. Only a change in place is new.
	const [received, setReceived] = useState({ value, arrived: false });
	const face = faces.get(value ?? "");
	if (received.value !== value) setReceived({ value, arrived: true });
	if (!value) return null;
	if (!face) return <span className="message-reaction">{value}</span>;
	return <ReactionButton key={face.name} face={face} arrived={received.arrived} />;
}

function ReactionButton({ face, arrived }: { face: ReturnType<typeof artwork>; arrived: boolean }) {
	const { t } = useTranslation();
	// A fresh image timeline lets two equal reactions play independently.
	function animation() {
		return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
			? undefined
			: new Blob([face.svg], { type: "image/svg+xml" });
	}
	const [playback, setPlayback] = useState(() => (arrived ? animation() : undefined));
	const url = useObjectUrl(playback);
	return (
		<button
			type="button"
			className="message-reaction"
			aria-label={t(`chat.reaction.${face.name}`)}
			onClick={() => setPlayback(animation())}
		>
			<img alt="" draggable={false} src={url || face.src} />
		</button>
	);
}
