import type { ReactNode } from "react";

/** A character that may not start a line: closing punctuation, a dash or a percent sign. */
const NO_LINE_START = /^[，。、；：！？）》」』”’…—·%-]/u;
/** A character that may not end a line: an opening bracket or quote. */
const NO_LINE_END = /[（《「『“‘]$/u;
const HAN = /\p{Script=Han}/u;

/**
 * A landing-page heading that breaks only between words.
 *
 * Chinese has no spaces, so a browser breaks a line between any two characters, even in the middle
 * of a word (「个 / 人」). `word-break: keep-all` stops that, but then nothing breaks at all, so the
 * break opportunities are placed between the words the browser's own segmenter finds. Spaces and
 * punctuation keep their own break behaviour, and a line never starts with a full stop or ends
 * with an opening quote.
 *
 * English is returned untouched: it already breaks at its spaces. So is any text when the browser
 * has no segmenter, so an older browser never gets a line it cannot wrap.
 */
export function HeadingText({ text }: { text: string }): ReactNode {
	if (!HAN.test(text) || typeof Intl.Segmenter !== "function") return text;
	const parts = [...new Intl.Segmenter("zh", { granularity: "word" }).segment(text)];
	return (
		<span className="lp-phrase">
			{parts.map((part) => {
				const previous = parts[parts.indexOf(part) - 1]?.segment;
				const breaks =
					previous !== undefined &&
					!/\s$/.test(previous) &&
					!/^\s/.test(part.segment) &&
					!NO_LINE_START.test(part.segment) &&
					!NO_LINE_END.test(previous);
				return (
					<span key={part.index}>
						{breaks ? <wbr /> : null}
						{part.segment}
					</span>
				);
			})}
		</span>
	);
}
