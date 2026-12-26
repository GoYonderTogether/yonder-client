import { describe, expect, it } from "vitest";
import { readerMarkdown } from "./reader-markdown.ts";

describe("Markdown file reading", () => {
	it("discards banners, source URLs and multiline comments but keeps prose", () => {
		const text = readerMarkdown(
			'<div align="center"><picture><source srcset="https://example.invalid/logo"><img src="https://example.invalid/image"></picture></div>\n\n<!-- internal\n note -->\n\n**Title**\n\n<div>Body</div>',
		);
		expect(text).not.toMatch(/example\.invalid|internal|note|<div|picture/);
		expect(text).toContain("**Title**");
		expect(text).toContain("Body");
	});
	it("keeps literal HTML inside inline and fenced examples", () => {
		const s = [
			"<br>",
			"",
			'`<img src="x">` and ``a`<br>b``',
			"",
			"````html",
			"```",
			"<!-- keep -->",
			"<div>text</div>",
			"````",
		].join("\n");
		const clean = readerMarkdown(s);
		expect(clean).toContain('`<img src="x">` and ``a`<br>b``');
		expect(clean).toContain("````html\n```\n<!-- keep -->\n<div>text</div>\n````");
	});
	it("does not pass through raw active HTML or event attributes", () => {
		const clean = readerMarkdown(
			'<script>danger()</script>\n\n<span onclick="danger()">Visible</span>\n\n<iframe src="https://example.invalid"></iframe>',
		);
		expect(clean).not.toMatch(/danger|example\.invalid|<script|onclick|iframe/);
		expect(clean).toContain("Visible");
	});
});
