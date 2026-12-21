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

function show(mode: string, current: string | null = null) {
	chrome.mode = mode;
	const open = vi.fn();
	const i18n = createI18n("en");
	const list = (id: string | null) => (
		<I18nextProvider i18n={i18n}>
			<MeList current={id} onOpen={open} />
		</I18nextProvider>
	);
	const view = render(list(current));
	return { open, navigate: (id: string | null) => view.rerender(list(id)) };
}

const button = (name: string) => screen.getByRole("button", { name });

test.each(["wide", "compact", "mobile"])("%s shows six destinations, with a direct About action", async (mode) => {
	const { open } = show(mode);
	expect(screen.getByRole("navigation", { name: "Me" })).toBeVisible();
	expect(screen.getAllByRole("button")).toHaveLength(6);
	expect(screen.getAllByRole("button", { expanded: false })).toHaveLength(5);
	const account = button("Profile and account");
	expect(account).toHaveTextContent("A person");
	expect(account).toHaveTextContent("@person");
	expect(account).not.toHaveTextContent("Long profile biography");
	await userEvent.click(account);
	await userEvent.click(button("Edit profile"));
	expect(open).toHaveBeenCalledWith("profile");
	await userEvent.click(button("Usage and services"));
	expect(account).toHaveAttribute("aria-expanded", "false");
	await userEvent.click(button("Invite and share"));
	expect(open).toHaveBeenCalledWith("invite");
	await userEvent.click(button("About"));
	expect(open).toHaveBeenCalledWith("about");
});

test.each(["wide", "mobile"])("%s restores the selected group on deep links and after Back", async (mode) => {
	const { open, navigate } = show(mode, "models");
	const models = button("Models");
	expect(models).toHaveAttribute("aria-current", "page");
	expect(models).toHaveClass("bg-[var(--color-bg-selected)]", "focus-visible:outline-2");
	models.focus();
	await userEvent.keyboard("{Enter}");
	expect(open).toHaveBeenCalledWith("models");
	const bots = button("My assistants");
	bots.focus();
	await userEvent.keyboard(" ");
	expect(screen.queryByRole("button", { name: "Models" })).toBeNull();
	expect(bots).toHaveFocus();
	navigate("skills");
	expect(button("Skills")).toHaveAttribute("aria-current", "page");
	navigate("connectors");
	expect(button("Sources")).toHaveAttribute("aria-expanded", "true");
	expect(button("Connectors")).toHaveAttribute("aria-current", "page");
	navigate(null);
	fireEvent.click(button("Devices"));
	expect(open).toHaveBeenCalledWith("devices");
});
