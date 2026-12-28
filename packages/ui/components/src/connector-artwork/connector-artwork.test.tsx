// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import hackernews from "../brand-icon/hackernews.svg";
import custom from "./assets/custom.svg";
import mail from "./assets/mail.svg";
import notes from "./assets/notes.svg";
import { ConnectorArtwork } from "./connector-artwork.tsx";

test("read and write share the source icon, drawn at the full requested size", () => {
	const { container, rerender } = render(<ConnectorArtwork id="apple-notes" brand="apple-notes" />);
	const image = () => container.querySelector("img");
	expect(image()).toHaveAttribute("src", notes);
	expect(image()).toHaveAttribute("width", "40");
	rerender(<ConnectorArtwork id="apple-notes-write" size={28} />);
	expect(image()).toHaveAttribute("src", notes);
	expect(image()).toHaveAttribute("width", "28");
});

test("custom sources keep a bundled brand or use the connector fallback", () => {
	const { container, rerender } = render(<ConnectorArtwork id="custom:example" brand="apple-notes" />);
	const image = () => container.querySelector("img");
	expect(image()).toHaveAttribute("src", expect.stringContaining("apple-notes.png"));
	rerender(<ConnectorArtwork id="custom:example" brand="unregistered" />);
	expect(image()).toHaveAttribute("src", custom);
	expect(image()).toHaveAttribute("aria-hidden", "true");
});

test("an old custom grant without a brand may still match a bundled slug", () => {
	const { container } = render(<ConnectorArtwork id="custom:apple-notes" />);
	expect(container.querySelector("img")).toHaveAttribute("src", expect.stringContaining("apple-notes.png"));
});

test.each(["amap", "mcdonalds", "luckin", "notion", "hackernews", "xiaohongshu", "douyin"])(
	"%s uses the same bundled artwork in the directory, details and custom grants",
	(slug) => {
		const { container, rerender } = render(<ConnectorArtwork id={`external:${slug}`} />);
		const source = container.querySelector("img")?.getAttribute("src");
		expect(source).toContain(slug === "hackernews" ? hackernews : `/${slug}.png`);
		for (const [id, size] of [
			[`custom:${slug}`, 28],
			[`external:${slug}`, 36],
			[slug, 40],
		] as const) {
			rerender(<ConnectorArtwork id={id} size={size} />);
			const image = container.querySelector("img");
			expect(image).toHaveAttribute("src", source);
			expect(image).toHaveAttribute("width", String(size));
			expect(image).toHaveAttribute("height", String(size));
			expect(image).toHaveAttribute("aria-hidden", "true");
		}
	},
);

test.each([
	["qq-mail", "qq-mail.png"],
	["gmail", "gmail.png"],
	["imap", mail],
	["apple-mail", mail],
])("%s mail icons do not require a brand override", (id, filename) => {
	const { container } = render(<ConnectorArtwork id={id} />);
	expect(container.querySelector("img")).toHaveAttribute("src", expect.stringContaining(filename));
});
