// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MeList } from "./me-list.tsx";
import { ME_SECTION_IDS } from "./sections.tsx";

const quota = vi.hoisted(() => ({ data: undefined as unknown }));
const chrome = vi.hoisted(() => ({ mode: "wide" }));
vi.mock("@yonder/ui-data", () => ({
	useQuota: () => quota,
	useInvite: () => ({ data: undefined }),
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

test.each(["wide", "compact", "mobile"])("%s opens every setting in one click under static headings", (mode) => {
	const { open } = show(mode);
	const nav = screen.getByRole("navigation", { name: "Me" });
	expect(nav.querySelector("[aria-expanded]")).toBeNull();
	expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(4);
	const profile = button("Edit profile");
	expect(profile).toHaveTextContent("A person");
	expect(profile).not.toHaveTextContent("@person");
	expect(profile).not.toHaveTextContent("Long profile biography");
	const rows = screen.getAllByRole("button");
	expect(rows).toHaveLength(13);
	expect(nav.querySelectorAll(".lucide-chevron-right")).toHaveLength(mode === "mobile" ? 12 : 0);
	expect(nav.querySelectorAll("svg.lucide:not(.lucide-chevron-right)")).toHaveLength(12);
	expect(nav.classList.contains("me-phone-list")).toBe(mode === "mobile");
	for (const row of rows) {
		expect(row).toBeVisible();
		fireEvent.click(row);
	}
	expect(open.mock.calls.map(([id]) => id)).toEqual(ME_SECTION_IDS);
});

test.each(["wide", "mobile"])("%s keeps deep links, keyboard activation and Back selection", async (mode) => {
	const { open, navigate } = show(mode, "models");
	const models = button("Models and services");
	expect(models).toHaveAttribute("aria-current", "page");
	expect(models).toHaveClass("bg-[var(--color-bg-selected)]", "focus-visible:outline-2");
	models.focus();
	await userEvent.keyboard("{Enter}");
	expect(open).toHaveBeenCalledWith("models");
	navigate("devices");
	expect(button("My devices")).toHaveAttribute("aria-current", "page");
	navigate("connectors");
	expect(models).not.toHaveAttribute("aria-current");
	expect(button("Connect apps")).toHaveAttribute("aria-current", "page");
	navigate(null);
	expect(screen.queryByRole("button", { current: "page" })).toBeNull();
	button("About").focus();
	await userEvent.keyboard(" ");
	expect(open).toHaveBeenLastCalledWith("about");
});

test.each(["wide", "mobile"])("%s keeps usable points and both shortcuts right below invitations", (mode) => {
	const wallet = { gift: 25, purchased: 3000, membership: 62, legacy: 1, daily: { remaining: 10.75 } };
	const membership = { plans: [{ id: "free" }], wallet, checkout: "preview" };
	quota.data = { membership, resetCards: {}, pools: { main: { daily: {} } } };
	try {
		const { open, navigate } = show(mode);
		const balance = button("Usage & credits 3,098.75 pts");
		expect(balance).toBeVisible();
		expect(screen.getAllByRole("button").indexOf(balance)).toBe(ME_SECTION_IDS.indexOf("invite") + 1);
		fireEvent.click(balance);
		fireEvent.click(button("Membership"));
		fireEvent.click(button("Top up points"));
		expect(open.mock.calls).toEqual([["quota"], ["quota/plans"], ["quota/topup"]]);
		navigate("quota");
		expect(screen.queryByRole("button", { name: "Membership" }) !== null).toBe(mode === "mobile");
		membership.checkout = "disabled";
		wallet.purchased = 0;
		navigate("quota");
		expect(button("Usage & credits 98.75 pts")).toHaveAttribute("aria-current", "page");
		expect(screen.queryByRole("button", { name: "Top up points" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Membership" })).toBeNull();
	} finally {
		quota.data = undefined;
	}
});
