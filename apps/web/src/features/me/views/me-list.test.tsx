// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MeList } from "./me-list.tsx";

const chrome = vi.hoisted(() => ({ mode: "wide" }));
vi.mock("@yonder/ui-data", () => ({
	useMe: () => ({ data: { member: { displayName: "A person", handle: "person", bio: "Long profile biography" } } }),
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<typeof import("@yonder/ui-shell")>()),
	useShellChrome: () => chrome,
}));

function show(mode: string) {
	chrome.mode = mode;
	const open = vi.fn();
	const view = render(
		<I18nextProvider i18n={createI18n("en")}>
			<MeList current="models" onOpen={open} />
		</I18nextProvider>,
	);
	return { ...view, open };
}

test.each(["wide", "compact"])(
	"desktop %s uses compact flat settings navigation with grey selection and keyboard activation",
	async (mode) => {
		const { container, open } = show(mode);
		const models = screen.getByRole("button", { name: "Models" });
		expect(screen.getByRole("navigation", { name: "Me" })).toBeVisible();
		expect(models).toHaveAttribute("aria-current", "page");
		expect(models).toHaveClass(
			"bg-[var(--color-bg-selected)]",
			"rounded-[var(--radius-control-sm)]",
			"focus-visible:outline-2",
			"py-[var(--spacing-1)]",
		);
		expect(models.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
		expect(models.querySelectorAll("svg")).toHaveLength(1);
		expect(models.querySelector("svg")?.parentElement).toBe(models);
		expect(container.querySelectorAll(".bg-\\[var\\(--color-bg-surface\\)\\]")).toHaveLength(0);
		expect(container.querySelectorAll(".group\\/row")).toHaveLength(0);
		expect(container.querySelectorAll("nav section h2, nav section h3")).toHaveLength(0);
		expect(models.closest("section")?.getAttribute("aria-label")?.trim()).toBeTruthy();
		models.focus();
		await userEvent.keyboard("{Enter}");
		expect(open).toHaveBeenCalledWith("models");
		fireEvent.click(screen.getByRole("button", { name: "Skills" }));
		expect(open).toHaveBeenCalledWith("skills");
	},
);

test("mobile keeps grouped cards, icon tiles, row chevrons and selection", () => {
	const { container } = show("mobile");
	const models = screen.getByRole("button", { name: "Models" });
	expect(models).toHaveAttribute("aria-current", "true");
	expect(models.querySelectorAll("svg")).toHaveLength(2);
	expect(models.querySelector("svg")?.parentElement?.tagName).toBe("SPAN");
	// Sections carry a title above their rows (docs/settings-forms.md), and every row is a list item.
	expect(container.querySelectorAll("section > h2").length).toBeGreaterThan(0);
	expect(models.closest("section li")).not.toBeNull();
	expect(screen.queryByRole("navigation", { name: "Me" })).toBeNull();
});

test.each(["wide", "mobile"])("%s keeps the profile compact and invitations in the general list", async (mode) => {
	const { open } = show(mode);
	const profile = screen.getByRole("button", { name: "Edit profile" });
	expect(profile).toHaveTextContent("A person");
	expect(profile).toHaveTextContent("@person");
	expect(profile).not.toHaveTextContent("Long profile biography");
	await userEvent.click(profile);
	expect(open).toHaveBeenCalledWith("profile");
	const invite = screen.getByRole("button", { name: "Invite and share" });
	expect(invite.closest("li")).not.toBeNull();
	expect(invite.closest("section")).toBe(screen.getByRole("button", { name: "About" }).closest("section"));
	await userEvent.click(invite);
	expect(open).toHaveBeenCalledWith("invite");
});
