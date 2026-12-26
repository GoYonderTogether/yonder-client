// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createRef, type Ref, useState } from "react";
import { expect, test, vi } from "vitest";
import { ListGroup, ListOption } from "../list/list.tsx";
import { Checkbox } from "./checkbox.tsx";

function Example({ checkboxRef }: { checkboxRef: Ref<HTMLInputElement> }) {
	const [checked, setChecked] = useState(false);
	return (
		<Checkbox ref={checkboxRef} checked={checked} onChange={(event) => setChecked(event.target.checked)}>
			Accept terms
		</Checkbox>
	);
}

test("checkbox toggles via its label and exposes the input ref", async () => {
	const user = userEvent.setup();
	const ref = createRef<HTMLInputElement>();
	render(<Example checkboxRef={ref} />);
	const checkbox = screen.getByRole("checkbox", { name: "Accept terms" });
	await user.click(screen.getByText("Accept terms"));
	expect(checkbox).toBeChecked();
	expect(ref.current).toBe(checkbox);
	ref.current?.focus();
	expect(checkbox).toHaveFocus();
	expect(checkbox).not.toHaveAttribute("data-focus-proxy");
	await user.keyboard(" ");
	expect(checkbox).not.toBeChecked();
});

test("checkbox and label use matching cursors and only respond to hover when enabled", () => {
	const view = render(<Checkbox>Accept terms</Checkbox>);
	const checkbox = screen.getByRole("checkbox");
	expect(checkbox.closest("label")).toHaveClass("cursor-pointer");
	expect(checkbox).toHaveClass(
		"cursor-pointer",
		"enabled:group-hover/choice:border-[var(--color-border-control-hover)]",
		"enabled:checked:group-hover/choice:bg-[var(--color-accent-hover)]",
	);
	view.rerender(<Checkbox disabled>Accept terms</Checkbox>);
	expect(checkbox).toBeDisabled();
	expect(checkbox).toHaveClass("cursor-inherit");
	expect(checkbox.closest("label")).toHaveClass("cursor-not-allowed", "opacity-[var(--opacity-disabled)]");
});

test("standalone and list checkboxes share the same mark, preserve the native label, and announce metadata separately", async () => {
	const user = userEvent.setup();
	const onSelect = vi.fn();
	render(
		<>
			<Checkbox id="filter" defaultChecked>
				Show selected
			</Checkbox>
			<ListGroup>
				<ListOption
					type="checkbox"
					title="Aurora"
					subtitle="Local"
					trailing="128K"
					name="model"
					value="a"
					checked
					onSelect={onSelect}
				/>
				<ListOption title="Cloud" name="location" value="cloud" checked onSelect={vi.fn()} />
			</ListGroup>
		</>,
	);
	const standalone = screen.getByRole("checkbox", { name: "Show selected" });
	const option = screen.getByRole("checkbox", { name: "Aurora", description: "Local 128K" });
	expect(standalone).toHaveAttribute("id", "filter");
	expect(standalone.closest("label")).toHaveClass(
		"pointer-coarse:after:absolute",
		"pointer-coarse:after:inset-[min(0px,calc((100%_-_var(--hit-target))/2))]",
	);
	expect(option.closest("label")).not.toHaveClass("pointer-coarse:after:absolute");
	expect(option.className).toBe(standalone.className);
	expect(screen.getByText("Aurora")).toHaveClass("[overflow-wrap:anywhere]");
	for (const input of [standalone, option]) {
		expect(input).toBeChecked();
		expect(input).toHaveClass(
			"border",
			"border-[var(--color-border-control)]",
			"checked:bg-[var(--color-accent)]",
			"rounded-[var(--radius-xs)]",
		);
		expect(input.nextElementSibling).toHaveClass("text-[var(--color-on-accent)]", "peer-checked:opacity-100");
	}
	const radio = screen.getByRole("radio", { name: "Cloud" });
	expect(radio).toHaveClass("rounded-[var(--radius-full)]");
	expect(radio.nextElementSibling).toHaveClass("bg-[var(--color-on-accent)]", "peer-checked:opacity-100");
	await user.click(screen.getByText("128K"));
	expect(onSelect).toHaveBeenCalledOnce();
	expect(option).toHaveFocus();
	expect(option).toHaveAttribute("data-focus-proxy");
	await user.keyboard(" ");
	expect(onSelect).toHaveBeenCalledTimes(2);
});
