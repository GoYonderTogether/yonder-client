import { expect, test } from "vitest";
import { formatSelection } from "./memory-format-selection.ts";

test("bold retains the selected words and toggles back without touching neighbouring text", () => {
	expect(formatSelection("沿湖走", 1, 2, "**")).toEqual({ from: 1, to: 2, text: "**湖**", start: 3, end: 4 });
	expect(formatSelection("沿**湖**走", 3, 4, "**")).toEqual({ from: 1, to: 6, text: "湖", start: 1, end: 2 });
	expect(formatSelection("", 0, 0, "**")).toEqual({ from: 0, to: 0, text: "****", start: 2, end: 2 });
});

test("block tools respect full lines, excluded trailing lines and a collapsed cursor", () => {
	expect(formatSelection("甲\n乙\n丙", 0, 4, "- ")).toEqual({ from: 0, to: 3, text: "- 甲\n- 乙", start: 0, end: 7 });
	expect(formatSelection("- 甲\n- 乙\n丙", 0, 7, "- ")).toEqual({ from: 0, to: 7, text: "甲\n乙", start: 0, end: 3 });
	expect(formatSelection("甲\n乙", 2, 2, "## ")).toEqual({ from: 2, to: 3, text: "## 乙", start: 5, end: 5 });
	expect(formatSelection("甲\n", 2, 2, "> ")).toEqual({ from: 2, to: 2, text: "> ", start: 4, end: 4 });
});
