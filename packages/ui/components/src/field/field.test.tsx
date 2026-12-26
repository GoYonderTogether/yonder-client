// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { CodeField } from "./code-field.tsx";
import { Field, TextArea, TextAreaField, TextField, TextInput } from "./field.tsx";
import { PasswordField } from "./password-field.tsx";
import { PhoneField } from "./phone-field.tsx";
import { SearchInput } from "./search-input.tsx";
import { SelectField } from "./select-field.tsx";

function PhoneForm() {
	const [country, setCountry] = useState("+86");
	const [phone, setPhone] = useState("");
	return (
		<Field label="Phone" htmlFor="phone">
			<PhoneField
				id="phone"
				countryLabel="Country code"
				countryCode={country}
				onCountryCodeChange={setCountry}
				countries={[
					{ code: "+86", label: "China +86" },
					{ code: "+65", label: "Singapore +65" },
				]}
				value={phone}
				onChange={(event) => setPhone(event.target.value)}
			/>
		</Field>
	);
}

function CodeForm({ onComplete }: { onComplete: (value: string) => void }) {
	const [value, setValue] = useState("");
	return <CodeField value={value} onChange={setValue} onComplete={onComplete} label="Code" />;
}

test("PhoneField selects a country with the keyboard and accepts a number", async () => {
	const user = userEvent.setup();
	render(<PhoneForm />);
	const trigger = screen.getByRole("button", { name: /Country code/ });
	await user.click(trigger);
	const china = screen.getByRole("option", { name: "China +86" });
	expect(china).toHaveFocus();
	await user.keyboard("{ArrowDown}");
	expect(screen.getByRole("option", { name: "Singapore +65" })).toHaveFocus();
	await user.keyboard("{Enter}");
	expect(trigger).toHaveFocus();
	expect(trigger).toHaveAccessibleName("Country code: Singapore +65");
	expect(trigger).not.toHaveAttribute("data-focus-proxy");
	expect(screen.getByRole("textbox", { name: "Phone" })).toHaveAttribute("data-focus-proxy");
	await user.type(screen.getByRole("textbox", { name: "Phone" }), "12345678");
	expect(screen.getByRole("textbox", { name: "Phone" })).toHaveValue("12345678");
	await user.click(trigger);
	await user.keyboard("{Escape}");
	expect(trigger).toHaveFocus();
	expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
	await user.click(trigger);
	fireEvent.pointerDown(document.body);
	expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
});

test("CodeField pastes six digits into one autofill input", async () => {
	const user = userEvent.setup();
	const complete = vi.fn();
	const { container } = render(<CodeForm onComplete={complete} />);
	const code = screen.getByRole("textbox", { name: "Code" });
	expect(code).toHaveAttribute("autocomplete", "one-time-code");
	await user.click(code);
	await user.paste("12 34 56");
	expect(code).toHaveValue("123456");
	expect(container.querySelectorAll("input")).toHaveLength(1);
	const cells = container.querySelector('[aria-hidden="true"]');
	expect(cells?.textContent).toBe("123456");
	expect(complete).toHaveBeenCalledExactlyOnceWith("123456");
});

test("PasswordField toggles visibility without losing the value", async () => {
	const user = userEvent.setup();
	render(
		<Field label="Password" htmlFor="password">
			<PasswordField id="password" showLabel="Show password" hideLabel="Hide password" defaultValue="secret" />
		</Field>,
	);
	const input = screen.getByLabelText("Password");
	expect(input).toHaveAttribute("type", "password");
	await user.click(input);
	await user.click(screen.getByRole("button", { name: "Show password" }));
	expect(input).toHaveAttribute("type", "text");
	expect(input).toHaveValue("secret");
	expect(input).toHaveFocus();
	await user.tab();
	expect(screen.getByRole("button", { name: "Hide password" })).toHaveFocus();
	await user.keyboard(" ");
	expect(input).toHaveAttribute("type", "password");
});

test("SelectField shares picker keyboard behaviour and error association", async () => {
	const user = userEvent.setup();
	const change = vi.fn();
	render(
		<SelectField
			label="Language"
			value="en"
			onChange={change}
			error="Required"
			options={[
				{ value: "en", label: "English" },
				{ value: "zh", label: "中文" },
			]}
		/>,
	);
	const trigger = screen.getByRole("button", { name: /Language/ });
	expect(trigger).toHaveAccessibleDescription("Required");
	expect(trigger).toHaveClass(
		"enabled:cursor-pointer",
		"transition-colors",
		"enabled:hover:bg-[var(--color-bg-subtle)]",
	);
	await user.click(trigger);
	const list = screen.getByRole("listbox", { name: "Language" });
	const option = within(list).getByRole("option", { name: "English" });
	expect(option).toHaveFocus();
	expect(option).toHaveClass("cursor-pointer", "active:bg-[var(--color-bg-active)]");
	await user.keyboard("{End}{Enter}");
	expect(change).toHaveBeenCalledWith("zh");
	expect(trigger).toHaveFocus();
});

test("inline selects extend their hover area without indenting the value", () => {
	render(
		<SelectField inline label="Language" value="en" onChange={vi.fn()} options={[{ value: "en", label: "English" }]} />,
	);
	expect(screen.getByRole("button", { name: /Language/ })).toHaveClass(
		"enabled:cursor-pointer",
		"enabled:hover:bg-[var(--color-bg-hover)]",
		"enabled:active:bg-[var(--color-bg-active)]",
		"justify-between",
		"w-[calc(100%+2*var(--spacing-1))]",
		"px-[var(--spacing-1)]",
		"-mx-[var(--spacing-1)]",
	);
});

test("SearchInput places its decorative icon before a named native search field and forwards input props", async () => {
	const change = vi.fn();
	const view = render(<SearchInput placeholder="Search contacts" name="q" maxLength={40} onChange={change} />);
	const search = screen.getByRole("searchbox", { name: "Search contacts" });
	expect(search.closest("[data-input-frame]")).toHaveClass("rounded-[var(--radius-full)]");
	expect(search.parentElement).toHaveAttribute("data-focus-frame");
	expect(search).toHaveAttribute("data-focus-proxy");
	expect(search).toHaveAttribute("placeholder", "Search contacts");
	expect(search).toHaveAttribute("name", "q");
	expect(search).toHaveAttribute("maxlength", "40");
	expect(search.previousElementSibling).toHaveClass("lucide-search");
	expect(search.previousElementSibling).toHaveAttribute("aria-hidden", "true");
	expect(search.nextElementSibling).toBeNull();
	await userEvent.type(search, "Ada");
	expect(search).toHaveValue("Ada");
	expect(change).toHaveBeenCalled();
	view.rerender(<SearchInput placeholder="Search contacts" aria-label="Find a person" disabled />);
	expect(screen.getByRole("searchbox", { name: "Find a person" })).toBeDisabled();
});

test("a long selected label keeps its full accessible name and complete selectable options", async () => {
	const user = userEvent.setup();
	const label = "Windows PC · Windows · 2026/11/16 01:23:45 · Work computer in the design studio";
	const change = vi.fn();
	render(
		<SelectField
			label="Device"
			value="device-a"
			options={[
				{ value: "device-a", label },
				{ value: "device-b", label: `${label} B` },
			]}
			onChange={change}
		/>,
	);
	const trigger = screen.getByRole("button", { name: `Device: ${label}` });
	await user.click(trigger);
	expect(screen.getByRole("option", { name: label })).toHaveFocus();
	await user.click(screen.getByRole("option", { name: `${label} B` }));
	expect(change).toHaveBeenCalledWith("device-b");
	expect(trigger).toHaveFocus();
});

test.each(["boxed", "inline"] as const)("inputs share the %s surface without important overrides", (appearance) => {
	render(
		<>
			<TextInput aria-label="Name" appearance={appearance} />
			<PasswordField aria-label="Password" showLabel="Show" hideLabel="Hide" appearance={appearance} />
			<TextArea aria-label="Notes" appearance={appearance} />
		</>,
	);
	for (const label of ["Name", "Password", "Notes"]) {
		const input = screen.getByLabelText(label);
		expect(input).not.toHaveAttribute("appearance");
		const surface = input.closest("[data-input-frame]") ?? input;
		expect(surface.className).not.toContain("!");
		if (appearance === "boxed") {
			expect(surface).toHaveClass(
				"boxed-edit",
				"border",
				"border-[var(--color-border-control)]",
				"bg-[var(--color-bg-surface)]",
			);
			expect(surface).not.toHaveClass("border-0");
		} else {
			expect(surface).toHaveClass(
				"border-0",
				"rounded-[var(--radius-control-sm)]",
				"bg-transparent",
				"px-[var(--spacing-1)]",
			);
			expect(surface).not.toHaveClass("border");
			expect(surface).toHaveClass("hover:shadow-[inset_0_-1px_var(--color-border-strong)]");
			expect(surface).toHaveClass("inline-edit");
		}
	}
});

test("inline notes grow beside a first-line label and boxed notes stay resizable", async () => {
	render(
		<>
			<Field inline label="Notes" htmlFor="notes">
				<TextArea id="notes" appearance="inline" rows={2} />
			</Field>
			<TextAreaField label="Bio" />
		</>,
	);
	const notes = screen.getByRole("textbox", { name: "Notes" });
	expect(screen.getByText("Notes").parentElement).toHaveClass("self-start");
	expect(notes).toHaveClass("resize-none", "field-sizing-content");
	expect(screen.getByRole("textbox", { name: "Bio" })).toHaveClass("resize-y");
	await userEvent.type(notes, "one{Enter}two");
	expect(notes).toHaveValue("one\ntwo");
});

test("inline fields keep errors and disabled states independent of hover", () => {
	render(
		<>
			<TextField inline appearance="boxed" label="Name" disabled />
			<TextAreaField appearance="inline" label="Notes" error="Required" />
		</>,
	);
	const frame = screen.getByLabelText("Name").closest("[data-input-frame]");
	expect(frame).toHaveClass("border-0", "cursor-not-allowed", "opacity-[var(--opacity-disabled)]");
	expect(frame?.className).not.toMatch(/!|hover:/);
	const notes = screen.getByLabelText("Notes");
	expect(notes).toHaveAccessibleDescription("Required");
	expect(notes).toHaveClass("border-0", "shadow-[inset_0_-1px_var(--color-danger)]");
	expect(notes.className).not.toMatch(/hover:|focus-within:/);
});

test("InputFrame applies explicit borders in normal and invalid states", () => {
	const view = render(
		<Field label="Password" htmlFor="border-test">
			<PasswordField id="border-test" showLabel="Show" hideLabel="Hide" />
		</Field>,
	);
	const normalFrame = screen.getByLabelText("Password").closest("[data-input-frame]");
	expect(normalFrame).toHaveClass("border", "border-[var(--color-border-control)]");

	view.rerender(
		<Field label="Password" htmlFor="border-test">
			<PasswordField id="border-test" showLabel="Show" hideLabel="Hide" invalid />
		</Field>,
	);
	const invalidFrame = screen.getByLabelText("Password").closest("[data-input-frame]");
	expect(invalidFrame).toHaveClass("border", "border-[var(--color-danger)]");
});

test("TextArea applies explicit borders in normal and invalid states", () => {
	const view = render(<TextArea aria-label="Notes" />);
	const normalArea = screen.getByRole("textbox", { name: "Notes" });
	expect(normalArea).not.toHaveAttribute("aria-describedby");
	expect(normalArea).toHaveClass("border", "border-[var(--color-border-control)]");

	view.rerender(<TextArea aria-label="Notes" invalid />);
	const invalidArea = screen.getByRole("textbox", { name: "Notes" });
	expect(invalidArea).toHaveClass("border", "border-[var(--color-danger)]");
});
