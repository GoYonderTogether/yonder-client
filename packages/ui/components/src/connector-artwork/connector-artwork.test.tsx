// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import custom from "./assets/custom.svg";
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
