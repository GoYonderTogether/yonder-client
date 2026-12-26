// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { DeviceIcon } from "./device-icon.tsx";

test.each([
	["macos", "laptop"],
	["windows", "monitor"],
	["linux", "monitor"],
	["android", "smartphone"],
	["ios", "smartphone"],
	["web", "globe"],
	["miniprogram", "message-circle"],
	["unknown", "monitor"],
])("renders the shared device glyph for %s", (platform, glyph) => {
	const { container } = render(<DeviceIcon platform={platform} className="custom" />);
	const icon = container.querySelector("svg");
	expect(icon).toHaveClass("custom", `lucide-${glyph}`);
	expect(icon).toHaveAttribute("aria-hidden", "true");
});
