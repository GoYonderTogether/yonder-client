import type { AgentCard } from "@yonder/protocol";

/** An update never moves a card back to an older version, whichever answer arrives last. */
export function newerCard(current: AgentCard | null, incoming: AgentCard): AgentCard {
	return current?.id === incoming.id && current.version >= incoming.version ? current : incoming;
}

/** How many lines of a card preview stay visible before the list scrolls inside the card. */
export const PREVIEW_MAX_LINES = 12;

/**
 * The fixed height a scrolling preview needs, in lines, or null when the preview fits: the mini
 * program's ScrollView scrolls only at a set height, so a short list keeps its natural height.
 */
export function previewHeightLines(markdown: string): number | null {
	let lines = 0;
	for (const line of markdown.split("\n")) {
		if (line.trim()) lines += Math.max(1, Math.ceil(textWidth(line) / PREVIEW_WIDTH_PER_LINE));
	}
	return lines > PREVIEW_MAX_LINES ? PREVIEW_MAX_LINES : null;
}

/** A full-width character takes about twice the room of a Latin one in the narrow card column. */
function textWidth(line: string): number {
	let width = 0;
	for (const character of line) width += FULL_WIDTH.test(character) ? 2 : 1;
	return width;
}

const FULL_WIDTH = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
/** Room for about 22 full-width characters per rendered line, so the estimate errs on the tall side. */
const PREVIEW_WIDTH_PER_LINE = 44;
