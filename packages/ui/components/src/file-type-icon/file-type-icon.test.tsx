// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { FileTypeIcon } from "./file-type-icon.tsx";

import { fileIcons } from "./icons.ts";

test.each([16, 20, 24, 30, 32])("file icons use a square decorative image at %ipx", (size) => {
	const { container } = render(<FileTypeIcon file={{ name: "manual.pdf" }} size={size} />);
	const icon = container.querySelector("img");
	expect(icon).toHaveAttribute("alt", "");
	expect(icon).toHaveAttribute("aria-hidden", "true");
	expect(icon).toHaveAttribute("draggable", "false");
	expect(icon).toHaveAttribute("width", String(size));
	expect(icon).toHaveAttribute("height", String(size));
	expect(icon).toHaveAttribute("src", fileIcons.pdf);
});

test.each([
	["manual.PDF", "application/octet-stream", "pdf"],
	["document.docx", "application/octet-stream", "word"],
	["document", "application/msword", "word"],
	["table.csv", "text/csv", "spreadsheet"],
	["slides.pptx", "application/octet-stream", "slides"],
	["clip.mp4", "application/octet-stream", "video"],
	["song.mp3", "application/octet-stream", "audio"],
	["photo", "image/png", "image"],
	["notes.md", "application/octet-stream", "markdown"],
	["README.mdx", "", "markdown"],
	["article", "text/markdown", "markdown"],
	["unknown.bin", "application/octet-stream", "generic"],
	["photo.HEIC", "", "image"],
	["table.tsv", "text/plain", "spreadsheet"],
	["report.pages", "", "word"],
	["Slides.key", "", "slides"],
	["movie.ts", "VIDEO/MP2T; charset=binary", "video"],
	["sample.ts", "text/plain", "code"],
	["font.woff2", "", "font"],
	["model.usdz", "", "model"],
	["trace.geojson", "application/json", "map"],
	["log.tar.xz", "", "archive"],
	["audio", "audio/flac", "audio"],
	["demo.sqlite3", "", "database"],
	["draft.md.zip", "", "archive"],
	["notes.jsonl", "text/plain", "data"],
	["series.srt", "", "subtitle"],
	["plan.ics", "", "calendar"],
	["message.eml", "", "email"],
	["person.vcf", "", "contact"],
	["README", "", "text"],
	["notes.not-a-format", "", "generic"],
] as const)("classifies %s without opening the file", (name, mimeType, type) => {
	const { container } = render(<FileTypeIcon file={{ name, mimeType }} size={16} />);
	expect(container.firstElementChild).toHaveAttribute("data-file-type", type);
	expect(container.firstElementChild).toHaveAttribute("src", fileIcons[type]);
});

test("an explicit directory takes precedence over a file-like suffix", () => {
	const { container } = render(<FileTypeIcon file={{ name: "report.pdf", type: "directory" }} size={16} />);
	expect(container.firstElementChild).toHaveAttribute("data-file-type", "directory");
	expect(container.firstElementChild).toHaveAttribute("src", fileIcons.directory);
});
