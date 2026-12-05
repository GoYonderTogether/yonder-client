// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { expect, test } from "vitest";
import { Segmented } from "./segmented.tsx";

function Example() {
	const [value, setValue] = useState("a");
	return (
		<Segmented
			aria-label="View"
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
	expect(screen.getByRole("radio", { name: "Chats" }).className).toContain("--hit-target");
});
