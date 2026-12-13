const MOBILE_COMPOSER_MAX_LINES = 5;
/* The phone draft may take at most this share of the conversation above the dock, keyboard included. */
const MOBILE_COMPOSER_MAX_SHARE = 0.45;

export type MobileComposerLimit = {
	/** Lines the draft may show before it scrolls inside the field. */
	maxLines: number;
	/** The height that limit works out to, in pixels, padding included. */
	maxHeight: number;
	/** Lines the whole draft would need at the measured width, uncapped. */
	lines: number;
};

/** The expanded controls must not change their own height budget or the layout can oscillate. */
export function mobileComposerLimit(input: {
	/** Visible height of the conversation, header and tab bar excluded. */
	chat: number;
	/** Dock height minus the composer box: what the dock keeps around the draft. */
	chrome: number;
	/** The draft's scroll height at its current width, including padding. */
	textHeight: number;
	/** The editor's vertical padding, part of every line's height. */
	padding: number;
	lineHeight: number;
}): MobileComposerLimit {
	const { chat, chrome, textHeight, padding, lineHeight } = input;
	const available = chat * MOBILE_COMPOSER_MAX_SHARE - chrome;
	const maxLines = Math.max(1, Math.min(MOBILE_COMPOSER_MAX_LINES, Math.floor((available - padding) / lineHeight)));
	const lines = Math.max(1, Math.round((textHeight - padding) / lineHeight));
	return { maxLines, maxHeight: maxLines * lineHeight + padding, lines };
}

/** Both heights come from the compact grid column, independent of the expanded editor's width. */
export function mobileDraftIsMultiline(textHeight: number, oneLineHeight: number) {
	return textHeight > Math.ceil(oneLineHeight - 0.01) + 1;
}
