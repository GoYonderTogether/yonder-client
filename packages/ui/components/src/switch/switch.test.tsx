// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { Switch } from "./switch.tsx";

test("touch extends the switch vertically without covering an adjacent action", () => {
	render(<Switch aria-label="Enabled" />);
	expect(screen.getByRole("switch")).toHaveClass(
		"pointer-coarse:after:absolute",
		"pointer-coarse:after:inset-x-0",
		"pointer-coarse:after:inset-y-[min(0px,calc((100%_-_var(--hit-target))/2))]",
	);
});

test("an uncontrolled switch exposes the live native value after toggling and reset", async () => {
	const user = userEvent.setup();
	render(
		<form>
			<Switch aria-label="Enabled" defaultChecked />
			<button type="reset">Reset</button>
		</form>,
	);
	const control = screen.getByRole("switch", { name: "Enabled" });
	expect(control).toBeChecked();
	await user.click(control);
	expect(control).not.toBeChecked();
	expect(control).not.toHaveAttribute("aria-checked", "true");
	await user.click(screen.getByRole("button", { name: "Reset" }));
	expect(control).toBeChecked();
});

test("a busy controlled switch keeps the supplied state and blocks toggles", async () => {
	const change = vi.fn();
	render(<Switch aria-label="Enabled" checked={false} busy onChange={change} />);
	const control = screen.getByRole("switch", { name: "Enabled" });
	expect(control).toHaveAttribute("aria-checked", "false");
	expect(control).toHaveAttribute("aria-busy", "true");
	await userEvent.click(control);
	expect(change).not.toHaveBeenCalled();
});
