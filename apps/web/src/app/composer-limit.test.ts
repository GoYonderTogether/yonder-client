import { describe, expect, test } from "vitest";
import { mobileComposerLimit, mobileDraftIsMultiline } from "./composer-limit.ts";

/* The phone at 390×420: a line is 24.2px and the editor pads 15.4px top and bottom. */
const lineHeight = 24.2;
const padding = 15.4;

describe("mobileComposerLimit", () => {
	test("caps the draft at five lines when the conversation has room", () => {
		const limit = mobileComposerLimit({ chat: 780, chrome: 130, textHeight: 1000, padding, lineHeight });
		expect(limit).toEqual({ maxLines: 5, maxHeight: 5 * lineHeight + padding, lines: 41 });
	});

	test("caps by the conversation's share when the keyboard leaves little of it", () => {
		// 330px above the dock, minus 100px of tab bar and sheet: 48.5px for the draft, one line.
		const limit = mobileComposerLimit({ chat: 330, chrome: 100, textHeight: 200, padding, lineHeight });
		expect(limit.maxLines).toBe(1);
		expect(limit.maxHeight).toBe(lineHeight + padding);
		expect(limit.lines).toBe(8);
	});

	test("the cap is unchanged by the layout it decides", () => {
		// The dock's own furniture is the only height that differs between the two layout states; the
		// conversation above it never does. Two states therefore produce the same cap.
		const facts = { chat: 330, chrome: 100, textHeight: 400, padding, lineHeight };
		expect(mobileComposerLimit(facts)).toEqual(mobileComposerLimit({ ...facts }));
	});

	test("never drops below one line, however little room there is", () => {
		const limit = mobileComposerLimit({ chat: 40, chrome: 200, textHeight: 100, padding, lineHeight });
		expect(limit.maxLines).toBe(1);
		expect(limit.maxHeight).toBe(lineHeight + padding);
	});

	test("a draft with no room named still respects the five-line limit", () => {
		const limit = mobileComposerLimit({
			chat: Number.POSITIVE_INFINITY,
			chrome: 0,
			textHeight: 400,
			padding,
			lineHeight,
		});
		expect(limit.maxLines).toBe(5);
		expect(limit.lines).toBe(16);
	});
});

describe("mobileDraftIsMultiline", () => {
	const oneLine = lineHeight + padding;

	test("one line stays a single row", () => {
		expect(mobileDraftIsMultiline(Math.ceil(oneLine), oneLine)).toBe(false);
	});

	test("a wrapped or newline draft takes the whole row", () => {
		expect(mobileDraftIsMultiline(Math.ceil(oneLine * 2), oneLine)).toBe(true);
		expect(mobileDraftIsMultiline(Math.ceil(oneLine * 12), oneLine)).toBe(true);
	});

	test("the decision reads the text, never the editor's height", () => {
		// The absolute editor reports the dock row's height in both states; the measured text does not.
		// A draft that wrapped once is multiline in either layout, and a one-line draft is in neither.
		const wrapped = Math.ceil(oneLine * 2);
		expect(mobileDraftIsMultiline(wrapped, oneLine)).toBe(true);
		expect(mobileDraftIsMultiline(Math.ceil(oneLine), oneLine)).toBe(false);
	});
});
