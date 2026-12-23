// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { IconButton } from "../icon-button/icon-button.tsx";
import { Button } from "./button.tsx";

test.each(["sm", "md"] as const)("the %s icon expands in both axes only for coarse pointers", (size) => {
	render(
		<IconButton aria-label="More" size={size}>
			…
		</IconButton>,
	);
	const icon = screen.getByRole("button");
	expect(icon).toHaveClass(
		"pointer-coarse:after:absolute",
		"pointer-coarse:after:inset-[min(0px,calc((100%_-_var(--hit-target))/2))]",
	);
	expect(icon).not.toHaveClass("after:absolute");
	expect(icon).not.toHaveClass("pointer-coarse:after:inset-x-0");
});

test("small buttons enlarge vertically on touch and links share the gap", () => {
	render(
		<>
			<Button size="sm">Save</Button>
			<Button size="sm" variant="link">
				Select all
			</Button>
			<Button variant="link">Retry</Button>
		</>,
	);
	for (const button of screen.getAllByRole("button")) {
		expect(button).toHaveClass(
			"pointer-coarse:after:absolute",
			"pointer-coarse:after:inset-y-[min(0px,calc((100%_-_var(--hit-target))/2))]",
			button.textContent === "Save"
				? "pointer-coarse:after:inset-x-0"
				: "pointer-coarse:after:-inset-x-[var(--spacing-1)]",
		);
	}
});

test("a pressed danger button uses the darker danger surface with inverse text", () => {
	render(<Button variant="danger">Remove</Button>);
	expect(screen.getByRole("button")).toHaveClass(
		"enabled:active:bg-[var(--color-danger-hover)]",
		"enabled:active:text-[var(--color-danger-inverse)]",
	);
});
