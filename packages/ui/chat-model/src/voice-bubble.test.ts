import { expect, test } from "vitest";
import { voiceBubbleWidth } from "./index.ts";

test("voice width scales with elapsed seconds, bounded at one second and ten minutes", () => {
	const width = (ms: number) => Number.parseFloat(voiceBubbleWidth(ms));
	expect(voiceBubbleWidth(200)).toBe(voiceBubbleWidth(1_000));
	expect(voiceBubbleWidth(1_000)).toMatch(/em$/);
	expect(width(3_000)).toBeLessThan(width(15_000));
	expect(width(15_000)).toBeLessThan(width(48_000));
	expect(width(48_000)).toBeLessThan(width(255_254));
	expect(width(255_254)).toBeLessThan(width(600_000));
	expect(width(600_000)).toBe(width(900_000));
});
