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
