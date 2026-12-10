// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, test, vi } from "vitest";
import { legacyRedirectRoutes } from "./legacy-redirects.tsx";

vi.mock("@yonder/ui-data", () => ({
	usePerson: () => ({ id: "me" }),
	useBot: () => ({ id: "my-bot", kind: "bot", displayName: "Mine" }),
	useContacts: () => ({ isPending: false, data: { items: [] } }),
	useConversations: () => ({
		isPending: false,
		data: {
			items: [
				{
					id: "friend-chat",
					kind: "direct",
					title: null,
					isPrimary: false,
					members: [
						{ memberId: "me", kind: "person", handle: "me", displayName: "Me", avatarUrl: null },
						{ memberId: "f", kind: "person", handle: "friend", displayName: "Friend", avatarUrl: null },
					],
				},
			],
		},
	}),
}));

function Probe() {
	const { pathname, search, hash } = useLocation();
	return <output>{`${pathname}${search}${hash}`}</output>;
}

async function landing(path: string, to: string) {
	render(
		<MemoryRouter initialEntries={[path]}>
			<Routes>
				{legacyRedirectRoutes()}
				<Route path="*" element={<Probe />} />
			</Routes>
		</MemoryRouter>,
	);
	await screen.findByText(to);
}

test.each([
	["/messages", "/ai"],
	["/messages/main?source=x#y", "/ai?source=x#y"],
	["/messages/bot-visits", "/ai"],
	["/messages/bot-visits/v1", "/ai"],
	["/messages/friend-chat", "/ai"],
	["/messages/unknown", "/ai"],
	["/ai/visits", "/ai"],
	["/ai/visits/v1", "/ai"],
	["/people", "/ai"],
	["/people/friend-chat", "/ai"],
	["/contacts", "/ai"],
	["/contacts/profile/alice", "/ai"],
	["/contacts/requests/r1", "/ai"],
])("the old path %s lands on %s", async (from, to) => {
	await landing(from, to);
});

afterEach(cleanup);
