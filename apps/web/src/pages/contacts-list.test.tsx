// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { expect, test, vi } from "vitest";
import { useContactScreens } from "../app/contact-screens.tsx";
import { usePageNavigation } from "../app/use-page-navigation.ts";
import { ContactsList, ContactsPagePlaceholder } from "./contacts-list.tsx";

const state = vi.hoisted(() => ({
	data: {
		items: [
			{ id: "person", kind: "person", handle: "alice", displayName: "Alice", avatarUrl: null, ownerId: null },
			{ id: "mine", kind: "bot", handle: "helper", displayName: "Helper", avatarUrl: null, ownerId: "me" },
			{
				id: "mine-with-duty",
				kind: "bot",
				handle: "scheduler",
				displayName: "Helper",
				avatarUrl: null,
				ownerId: "me",
				botRoleLabel: "Schedule meetings",
			},
			{
				id: "theirs",
				kind: "bot",
				handle: "stranger",
				displayName: "Stranger",
				avatarUrl: null,
				ownerId: "alice-id",
				botRoleLabel: "Private external note",
			},
		],
	},
	isPending: false,
	isError: false,
	refetch: vi.fn(),
}));
const humanMembers = vi.hoisted(() =>
	["me", "person", "other"].map((memberId) => ({
		memberId,
		kind: "person" as const,
		displayName: memberId,
		handle: memberId,
		avatarUrl: null,
	})),
);
const conversations = vi.hoisted(() => ({
	isPending: false,
	isError: false,
	isSuccess: true,
	refetch: vi.fn(),
	data: {
		items: [
			{ id: "g1", kind: "group", title: "Weekend plans", members: humanMembers, closedReason: null },
			{ id: "g2", kind: "group", title: "Old group", members: humanMembers, closedReason: "dissolved" },
			{ id: "d1", kind: "direct", title: "Direct chat", members: humanMembers, closedReason: null },
		],
	},
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useContacts: () => state,
	useConversations: () => conversations,
	usePerson: () => ({ id: "me" }),
	useFriendRequests: () => ({ data: { items: [] } }),
}));

function renderList(props: Partial<Parameters<typeof ContactsList>[0]> = {}) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<ContactsList onOpen={vi.fn()} {...props} />
		</I18nextProvider>,
	);
}

test("groups friends and group chats under their own headings", () => {
	renderList({ onOpenGroup: vi.fn() });
	expect(screen.queryByRole("heading", { name: "My assistants" })).not.toBeInTheDocument();
	expect(screen.getByRole("heading", { name: "Friends" })).toBeInTheDocument();
	expect(screen.getByRole("heading", { name: "Group chats" })).toBeInTheDocument();
	expect(screen.getByText("Alice")).toBeInTheDocument();
	expect(screen.queryByText("@alice")).not.toBeInTheDocument();
	expect(screen.getByText("Weekend plans")).toBeInTheDocument();
});

test("leaves out every bot, closed groups and direct chats", () => {
	renderList({ onOpenGroup: vi.fn() });
	expect(screen.queryByText("Helper")).not.toBeInTheDocument();
	expect(screen.queryByText("Stranger")).not.toBeInTheDocument();
	expect(screen.queryByText("Private external note")).not.toBeInTheDocument();
	expect(screen.queryByText("Old group")).not.toBeInTheDocument();
	expect(screen.queryByText("Direct chat")).not.toBeInTheDocument();
});

test("opens the selected profile and the selected group", () => {
	const open = vi.fn();
	const openGroup = vi.fn();
	renderList({ onOpen: open, onOpenGroup: openGroup });
	fireEvent.click(screen.getByRole("button", { name: /Alice/ }));
	expect(open).toHaveBeenCalledWith("alice");
	fireEvent.click(screen.getByRole("button", { name: /Weekend plans/ }));
	expect(openGroup).toHaveBeenCalledWith("g1");
});

test("shows no group section when the caller cannot open groups", () => {
	renderList();
	expect(screen.queryByRole("heading", { name: "Group chats" })).not.toBeInTheDocument();
});

test("query failure exposes retry, not fake contact rows", () => {
	state.isError = true;
	renderList();
	fireEvent.click(screen.getByRole("button", { name: "Try again" }));
	expect(state.refetch).toHaveBeenCalledOnce();
	state.isError = false;
});

test("the profile open in the detail pane marks only its matching contact as current", () => {
	renderList({ selectedHandle: "alice", onOpenGroup: vi.fn() });
	expect(screen.getByRole("button", { name: /Alice/ })).toHaveAttribute("aria-current", "true");
	expect(screen.getByRole("button", { name: /Weekend plans/ })).not.toHaveAttribute("aria-current");
});

test("waiting for groups or retrying them does not show an empty contacts list", () => {
	const friends = state.data.items;
	const rooms = conversations.data.items;
	try {
		state.data.items = [];
		conversations.data.items = [];
		conversations.isPending = true;
		const pending = renderList({ onOpenGroup: vi.fn() });
		expect(screen.getByRole("status")).toBeInTheDocument();
		expect(screen.queryByText("No contacts yet")).toBeNull();
		pending.unmount();
		conversations.isPending = false;
		conversations.isError = true;
		renderList({ onOpenGroup: vi.fn() });
		expect(screen.queryByText("No contacts yet")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Try again" }));
		expect(conversations.refetch).toHaveBeenCalledOnce();
	} finally {
		state.data.items = friends;
		conversations.data.items = rooms;
		conversations.isPending = false;
		conversations.isError = false;
	}
});

test("the desktop placeholder offers a chat when only groups exist", () => {
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ContactsPagePlaceholder hasFriends={false} onAddContact={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByText("Select a chat")).toBeVisible();
	expect(screen.queryByText("No contacts yet")).toBeNull();
});

vi.mock("./member-card.tsx", () => ({
	MemberCardView: ({ onOpenConversation }: { onOpenConversation: (id: string) => void }) => (
		<button type="button" onClick={() => onOpenConversation("new/1")}>
			Message
		</button>
	),
}));

function ContactsHarness() {
	const { pathname } = useLocation();
	const navigation = usePageNavigation(pathname);
	const detail = pathname.split("/").slice(2).map(decodeURIComponent);
	const group =
		detail[2] === "g1"
			? {
					id: "g1",
					kind: "group" as const,
					title: "Weekend plans",
					members: humanMembers,
					unreadCount: 0,
					pinned: false,
					lastMessageAt: null,
					version: 1,
				}
			: undefined;
	const screens = useContactScreens(detail, group, [], [], navigation);
	return (
		<>
			{screens.list}
			{detail[1] === "profile" && screens.content}
		</>
	);
}

test("opening a profile chat, switching groups and opening requests leaves one step back to contacts", async () => {
	const router = createMemoryRouter([{ path: "*", element: <ContactsHarness /> }], {
		initialEntries: ["/people/contacts"],
	});
	const key = router.state.location.key;
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<RouterProvider router={router} />
		</I18nextProvider>,
	);
	const press = async (name: RegExp) => {
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name }));
		});
	};
	await press(/Alice/);
	expect(router.state.location.pathname).toBe("/people/contacts/profile/alice");
	await press(/Message/);
	expect(router.state.location.pathname).toBe("/people/contacts/chat/new%2F1");
	expect(router.state.historyAction).toBe("REPLACE");
	await press(/Weekend plans/);
	expect(router.state.location.pathname).toBe("/people/contacts/chat/g1");
	expect(screen.getByRole("button", { name: /Weekend plans/ })).toHaveAttribute("aria-current", "true");
	await press(/New friends/i);
	expect(router.state.location.pathname).toBe("/people/contacts/requests");
	await act(() => router.navigate(-1));
	expect(router.state.location.key).toBe(key);
	router.dispose();
});
