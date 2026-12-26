// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { FileTypeIcon } from "./file-type-icon.tsx";

test.each([
	["manual.PDF", "application/octet-stream", "pdf", "file-type"],
	["document.docx", "application/octet-stream", "word", "file-pen-line"],
	["document", "application/msword", "word", "file-pen-line"],
	["table.csv", "text/csv", "spreadsheet", "file-spreadsheet"],
	["slides.pptx", "application/octet-stream", "slides", "file-chart-column"],
	["clip.mp4", "application/octet-stream", "video", "file-play"],
	["song.mp3", "application/octet-stream", "audio", "file-headphone"],
	["photo", "image/png", "image", "file-image"],
	["notes.md", "application/octet-stream", "text", "file-text"],
	["unknown.bin", "application/octet-stream", "generic", "file"],
])("%s has a stable file type icon and token color", (name, mimeType, type, glyph) => {
	const { container } = render(<FileTypeIcon file={{ name, mimeType }} size={32} />);
	const icon = container.firstElementChild as SVGElement;
	expect(icon.dataset.fileType).toBe(type);
	expect(icon).toHaveClass(`lucide-${glyph}`, "text-[var(--color-text-secondary)]");
	expect(icon).toHaveAttribute("width", "32");
	expect(icon).toHaveAttribute("aria-hidden", "true");
	expect(icon).toHaveAttribute("viewBox", "0 0 24 24");
});

test.each([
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
])("classifies %s without opening the file", (name, mimeType, type) => {
	const { container } = render(<FileTypeIcon file={{ name, mimeType }} size={16} />);
	expect(container.firstElementChild).toHaveAttribute("data-file-type", type);
});

test("an explicit directory takes precedence over a file-like suffix", () => {
	const { container } = render(<FileTypeIcon file={{ name: "report.pdf", type: "directory" }} size={16} />);
	expect(container.firstElementChild).toHaveAttribute("data-file-type", "directory");
	expect(container.firstElementChild).toHaveClass("lucide-folder");
});
