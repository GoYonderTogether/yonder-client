// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { expect, test } from "vitest";
import { Segmented } from "./segmented.tsx";

function Example({ tiles = false }: { tiles?: boolean }) {
	const [value, setValue] = useState("a");
	return (
		<Segmented
			aria-label="View"
			size={tiles ? "tiles" : "sm"}
			value={value}
			onChange={setValue}
			options={[
				{ value: "a", label: "A" },
				{ value: "b", label: "B", disabled: true },
				{ value: "c", label: "C" },
			]}
		/>
	);
}

test("arrow keys select and focus enabled segments, including wraparound", async () => {
	const user = userEvent.setup();
	render(<Example />);
	const first = screen.getByRole("radio", { name: "A" });
	const last = screen.getByRole("radio", { name: "C" });
	first.focus();
	await user.keyboard("{ArrowRight}");
	expect(last).toHaveFocus();
	expect(last).toBeChecked();
	await user.keyboard("{ArrowRight}");
	expect(first).toHaveFocus();
	expect(first).toBeChecked();
	await user.keyboard("{End}");
	expect(last).toHaveFocus();
	expect(last).toBeChecked();
});

test.each([false, true])("the active surface follows the selection with separators=%s", async (raised) => {
	const user = userEvent.setup();
	const options = [
		{ value: "a", label: "A" },
		{ value: "b", label: "B" },
	];
	const view = render(<Segmented aria-label="View" raised={raised} value="a" onChange={() => {}} options={options} />);
	const active = ["bg-[var(--color-segment-active)]", "shadow-[var(--shadow-segment)]"];
	expect(screen.getByText("A").parentElement).toHaveClass(...active);
	expect(screen.getByText("B").parentElement).not.toHaveClass(...active);
	view.rerender(<Segmented aria-label="View" raised={raised} value="b" onChange={() => {}} options={options} />);
	await user.tab();
	expect(screen.getByRole("radio", { name: "B" })).toHaveFocus();
	expect(screen.getByText("B").parentElement).toHaveClass(...active);
	expect(screen.getByText("A").parentElement).not.toHaveClass(...active);
});

test("the lg size is a full-width capsule at the segmented-lg height", () => {
	render(
		<Segmented
			aria-label="Tasks"
			size="lg"
			value="items"
			onChange={() => {}}
			options={[
				{ value: "items", label: "Items" },
				{ value: "goals", label: "Goals" },
			]}
		/>,
	);
	const group = screen.getByRole("radiogroup", { name: "Tasks" });
	expect(group.className).toContain("w-full");
	expect(group.className).toContain("--radius-full");
	expect(group.className).toContain("--segmented-lg");
});

test("the default size is the compact capsule", () => {
	render(<Segmented aria-label="View" value="a" onChange={() => {}} options={[{ value: "a", label: "A" }]} />);
	expect(screen.getByRole("radiogroup").className).toContain("--segmented-sm");
	expect(screen.getByRole("radiogroup").className).toContain("--radius-full");
});

test("page capsules span their row and use the normal control height without shrinking the radio hit target", () => {
	render(
		<Segmented
			aria-label="People"
			size="page"
			value="chats"
			onChange={() => {}}
			options={[{ value: "chats", label: "Chats" }]}
		/>,
	);
	const group = screen.getByRole("radiogroup", { name: "People" });
	expect(group.className).toContain("w-full");
	expect(group.className).toContain("--control-md");
	const radio = screen.getByRole("radio", { name: "Chats" });
	expect(radio).toHaveClass("h-full", "pointer-coarse:min-h-[var(--hit-target)]");
	expect(radio).not.toHaveClass("min-h-[var(--hit-target)]");
});

test("preview tiles keep native radio navigation without a track or selected capsule", async () => {
	const user = userEvent.setup();
	render(<Example tiles />);
	expect(screen.getByRole("radiogroup")).not.toHaveClass("bg-[var(--color-segment-track)]");
	await user.tab();
	await user.keyboard("{ArrowRight}");
	const next = screen.getByRole("radio", { name: "C" });
	expect(next).toBeChecked();
	expect(next).toHaveFocus();
	expect(next.nextElementSibling).not.toHaveClass("bg-[var(--color-segment-active)]");
});
