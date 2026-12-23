import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { isStyleChoice, isThemeChoice, resolveTheme, THEME_CHOICES } from "./theme.ts";

function relativeLuminance(hex: string): number {
	const clean = hex.replace("#", "");
	const channels = [0, 2, 4].map((index) => {
		const value = Number.parseInt(clean.slice(index, index + 2), 16) / 255;
		return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function contrastRatio(a: string, b: string): number {
	const lighter = Math.max(relativeLuminance(a), relativeLuminance(b));
	const darker = Math.min(relativeLuminance(a), relativeLuminance(b));
	return (lighter + 0.05) / (darker + 0.05);
}

function readToken(block: string, name: string): string {
	const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
	if (!match?.[1]) throw new Error(`Missing token ${name}`);
	return match[1];
}

describe("theme", () => {
	test("system follows the operating system", () => {
		expect(resolveTheme("system", true)).toBe("dark");
		expect(resolveTheme("system", false)).toBe("light");
	});

	test("an explicit choice wins over the system", () => {
		expect(resolveTheme("light", true)).toBe("light");
		expect(resolveTheme("dark", false)).toBe("dark");
	});

	test("only the three documented choices are valid", () => {
		expect(THEME_CHOICES).toEqual(["system", "light", "dark"]);
		expect(isThemeChoice("system")).toBe(true);
		expect(isThemeChoice("sepia")).toBe(false);
		expect(isThemeChoice(null)).toBe(false);
	});

	test("only the documented styles are valid", () => {
		expect(isStyleChoice("glow")).toBe(true);
		expect(isStyleChoice("unknown")).toBe(false);
	});

	describe.each(["light", "dark"])("%s theme contrast", (theme) => {
		const tokensCss = readFileSync(resolve(import.meta.dirname, "tokens.css"), "utf8");
		const block = tokensCss.split(`[data-theme="${theme}"] {`)[1]?.split("}")[0] ?? "";

		test.each(["--color-bg-surface", "--color-bg-chrome", "--color-bg-raised"])(
			"selection and field edges maintain 3:1 contrast on %s",
			(background) => {
				for (const edge of ["--color-border-control", "--color-border-control-hover", "--color-accent"]) {
					expect(contrastRatio(readToken(block, edge), readToken(block, background)), edge).toBeGreaterThanOrEqual(3);
				}
			},
		);

		test.each(["--color-border-control", "--color-border-control-hover"])(
			"off switch thumb stands out on %s",
			(track) => {
				expect(contrastRatio(readToken(block, "--color-switch-thumb"), readToken(block, track))).toBeGreaterThanOrEqual(
					3,
				);
			},
		);

		test.each(["--color-accent", "--color-accent-hover"])("checks and button text stand out on %s", (fill) => {
			expect(contrastRatio(readToken(block, "--color-on-accent"), readToken(block, fill))).toBeGreaterThanOrEqual(4.5);
		});

		test("destructive button text maintains at least 4.5:1 contrast on hover", () => {
			expect(
				contrastRatio(readToken(block, "--color-danger-inverse"), readToken(block, "--color-danger-hover")),
			).toBeGreaterThanOrEqual(4.5);
		});
	});

	test("controls.css suppresses Edge/WebView2 native password reveal and clear icons", () => {
		const controlsCss = readFileSync(resolve(import.meta.dirname, "controls.css"), "utf8");
		expect(controlsCss).toMatch(/::-ms-reveal/);
		expect(controlsCss).toMatch(/::-ms-clear/);
		expect(controlsCss).toMatch(/display:\s*none/);
	});
});
