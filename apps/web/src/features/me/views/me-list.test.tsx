// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { botBubblePath, botFacePaths } from "@yonder/chat-model";
import { createI18n } from "@yonder/ui-i18n";
import { ICON_STROKE } from "@yonder/ui-tokens";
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
	expect(ME_SECTION_IDS).not.toContain("channels");
	expect(ME_SECTION_IDS).not.toContain("skills");
	expect(rows).toHaveLength(ME_SECTION_IDS.length);
	expect(nav.querySelectorAll(".lucide-chevron-right")).toHaveLength(mode === "mobile" ? rows.length : 2);
	const icons = nav.querySelectorAll("svg.lucide:not(.lucide-chevron-right)");
	expect(icons).toHaveLength(rows.length - 1);
	for (const icon of icons) {
		expect(icon).toHaveClass(mode === "mobile" ? "size-[var(--icon-md)]" : "size-[var(--icon-sm)]");
		expect(icon).toHaveAttribute("aria-hidden", "true");
		expect(icon).toHaveAttribute("stroke-width", String(ICON_STROKE.normal));
	}
	const paths = button("My AI Assistants").querySelectorAll("svg:first-child path");
	const face = botFacePaths(1);
	expect(paths[0]).toHaveAttribute("d", botBubblePath);
	expect(paths[1]).toHaveAttribute("d", face.left + face.right);
	expect(paths[1]?.getAttribute("transform")).toContain(face.transform);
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

test.each(["wide", "mobile"])("%s has one stable membership entry, with no payment shortcuts", (mode) => {
	quota.data = {
		membership: { wallet: { tier: "plus", purchased: 200 }, checkout: "preview", plans: [{ id: "plus" }] },
	};
	try {
		const { open, navigate } = show(mode);
		const entry = screen.getByRole("button", { name: /Membership & points.*Plus/ });
		expect(screen.getAllByRole("button").indexOf(entry)).toBe(ME_SECTION_IDS.indexOf("invite") + 1);
		fireEvent.click(entry);
		expect(open.mock.calls).toEqual([["quota"]]);
		for (const current of ["quota", "invite", "quota"]) {
			navigate(current);
			expect(entry).toBeVisible();
			expect(entry.hasAttribute("aria-current")).toBe(current === "quota");
			expect(screen.queryByRole("button", { name: "Top up points" })).toBeNull();
			expect(screen.queryByRole("button", { name: "Membership" })).toBeNull();
			expect(screen.queryByRole("progressbar")).toBeNull();
		}
	} finally {
		quota.data = undefined;
	}
});
