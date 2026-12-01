/**
 * How tall the phone draft may grow, kept apart from the composer so it can be tested without a
 * browser. Every input is a fact about the screen, never about the layout the answer decides.
 */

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

/**
 * The space the draft may use, measured so that the answer cannot move what it was measured from.
 *
 * - `chat` is the conversation above the dock, header excluded. The dock's own height does not enter
 *   it: the dock is taller while the layout is expanded and shorter otherwise, so a limit that read
 *   the dock would shrink exactly when the draft expanded, un-expanding it, which raises the limit
 *   again — the flip loop a phone shows while its keyboard is up.
 * - `chrome` is what the dock keeps around the draft: the tab bar, the sheet padding, the composer
 *   box's padding. It is read from elements that sit outside the draft, so it is the same in both
 *   layout states. The editor is not in it.
 * - `textHeight` is the whole draft's wrapped height at the column a one-line draft gets, measured
 *   uncapped in a hidden mirror. It never depends on the cap, so the cap can be computed from it.
 */
export function mobileComposerLimit(input: {
	/** Visible height of the conversation, header and tab bar excluded. */
	chat: number;
	/** Dock height minus the composer box: what the dock keeps around the draft. */
	chrome: number;
	/** The draft's full wrapped height at the one-line column, padding included. */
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

/**
 * Whether the draft is past one line, judged from the text itself and the column it was measured in.
 *
 * `textHeight` was measured at the one-line column, so one line there is one line's height plus the
 * padding. Reading the editor's own height would not do: the editor is absolute inside the surface
 * and takes the dock row's height, so it reports the same number in both layout states. `scrollHeight`
 * rounds up to whole pixels, so the one line it is compared with is rounded up the same way.
 */
export function mobileDraftIsMultiline(textHeight: number, oneLineHeight: number) {
	return textHeight > Math.ceil(oneLineHeight - 0.01) + 1;
}
