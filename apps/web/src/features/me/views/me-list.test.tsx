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
	expect(rows).toHaveLength(13);
	expect(nav.querySelectorAll(".lucide-chevron-right")).toHaveLength(mode === "mobile" ? 12 : 0);
	const icons = nav.querySelectorAll("svg.lucide:not(.lucide-chevron-right)");
	expect(icons).toHaveLength(12);
	for (const icon of icons) {
		expect(icon).toHaveClass(mode === "mobile" ? "size-[var(--icon-md)]" : "size-[var(--icon-sm)]");
		expect(icon).toHaveAttribute("aria-hidden", "true");
		expect(icon).toHaveAttribute("stroke-width", String(ICON_STROKE.normal));
	}
	const paths = button("My Bots").querySelectorAll("svg:first-child path");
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

test.each(["wide", "mobile"])("%s keeps usable points and both shortcuts right below invitations", (mode) => {
	const wallet = {
		tier: "plus",
		gift: 25,
		purchased: 3000,
		membership: 62,
		legacy: 1,
		daily: { remaining: 10.75, granted: 330, resetsAt: "2026-12-30T21:30:00Z" },
	};
	const membership = { plans: [{ id: "free" }], wallet, checkout: "preview" };
	quota.data = { membership, resetCards: {}, pools: { main: { daily: {} } } };
	try {
		const { open, navigate } = show(mode);
		const balance = screen.getByRole("button", { name: /Usage & credits.*Plus.*3,098.75/ });
		expect(balance).toHaveTextContent("10.75 / 330");
		expect(balance).toHaveTextContent("05:30");
		const bar = screen.getByRole("progressbar", { name: /Daily/i });
		expect(bar).toHaveAttribute("max", "330");
		expect(bar).toHaveAttribute("value", "10.75");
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
		expect(screen.getByRole("button", { name: /Usage & credits.*98.75/ })).toHaveAttribute("aria-current", "page");
		expect(screen.queryByRole("button", { name: "Top up points" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Membership" })).toBeNull();
	} finally {
		quota.data = undefined;
	}
});

test.each([
	{ daily: { remaining: 0, granted: 300 }, purchased: 0, expected: "0 pts", showBar: true },
	{ daily: { remaining: 0, granted: 300 }, purchased: 4_000_000.25, expected: "4,000,000.25 pts", showBar: true },
	{ daily: undefined, purchased: 500, expected: "500 pts", showBar: false },
	{ daily: { remaining: NaN, granted: 300 }, purchased: 2, expected: "2 pts", showBar: false },
	{ daily: { remaining: -40, granted: 0 }, purchased: 0, expected: "0 pts", showBar: false },
])(
	"settings show $expected without making daily credit promises on invalid grants ($daily)",
	({ daily, purchased, expected, showBar }) => {
		const wallet = { tier: "free", daily, purchased, gift: 0, membership: 0 };
		quota.data = {
			membership: { plans: [], wallet, checkout: "disabled" },
			cycle: { resetsAt: "2026-12-29T20:15:00Z" },
			pools: { main: {} },
		};
		try {
			const { open } = show("mobile");
			const summary = screen.getByRole("button", { name: /Usage & credits.*Free/ });
			expect(summary).toHaveTextContent(expected);
			expect(summary).not.toHaveTextContent(/NaN|Infinity/);
			if (showBar) {
				expect(screen.getByRole("progressbar")).toHaveAttribute("value", "0");
				expect(summary).toHaveTextContent("04:15");
			} else {
				expect(screen.queryByRole("progressbar")).toBeNull();
				expect(summary).not.toHaveTextContent("04:15");
			}
			fireEvent.click(summary);
			expect(open).toHaveBeenCalledWith("quota");
			expect(screen.queryByRole("button", { name: "Top up points" })).toBeNull();
		} finally {
			quota.data = undefined;
		}
	},
);
