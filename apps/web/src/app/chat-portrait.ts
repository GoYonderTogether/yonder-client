import { createContext } from "react";

// React owns the portal contents. Move only its stable host, keeping the same
// image, SVG and animation clock through drag cancellation and the entire exit.
export function createChatPortrait() {
	const host = document.createElement("span");
	host.className = "pointer-events-none flex size-full";
	let source: HTMLSpanElement | null = null;
	let target: HTMLSpanElement | null = null;
	function place() {
		const slot = target ?? source;
		if (!slot) host.remove();
		else if (slot !== host.parentElement) slot.append(host);
	}
	return {
		host,
		source(node: HTMLSpanElement | null) {
			source = node;
			place();
		},
		target(node: HTMLSpanElement | null) {
			target = node;
			place();
		},
	};
}

export const ChatPortrait = createContext<ReturnType<typeof createChatPortrait> | null>(null);
