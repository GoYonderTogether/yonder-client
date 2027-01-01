import { expect, test } from "vitest";
import { voiceBubbleWidth } from "./index.ts";

test("voice width scales with elapsed seconds, bounded at one second and ten minutes", () => {
	const width = (ms: number) => Number.parseFloat(voiceBubbleWidth(ms).slice(4));
	expect(voiceBubbleWidth(200)).toBe(voiceBubbleWidth(1_000));
	expect(voiceBubbleWidth(1_000)).toBe("min(5em, 50vw)");
	expect(voiceBubbleWidth(600_000)).toMatch(/em, 50vw\)$/);
	for (let seconds = 1; seconds <= 15; seconds++) {
		expect(width(seconds * 1000)).toBe(5 + 1.75 * Math.log(seconds));
	}
	expect(width(15_000)).toBeLessThan(width(16_000));
	expect(width(15_000)).toBeLessThan(width(48_000));
	expect(width(48_000)).toBeLessThan(width(255_254));
	expect(width(255_254)).toBeLessThan(width(600_000));
	expect(width(600_000)).toBeCloseTo(13.4, 1);
	expect(width(600_000)).toBe(width(900_000));
});
