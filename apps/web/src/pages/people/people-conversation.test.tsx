// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import type { Conversation } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ pair: null as unknown, items: [] as unknown[] }));
vi.mock("@yonder/ui-data", () => ({
	usePerson: () => ({ id: "me" }),
	useContacts: () => ({ data: { items: [] } }),
}));
vi.mock("../../app/use-conversation-groups.ts", () => ({
	useConversationGroups: () => ({ items: state.items, pairOf: () => state.pair }),
}));
vi.mock("../messages-page.tsx", () => ({
	ConversationPage: ({ header }: { header?: { title?: string; caption?: string; trailing?: ReactNode } }) => (
		<div>
			<span data-testid="title">{header?.title}</span>
			<span data-testid="caption">{header?.caption}</span>
			{header?.trailing}
		</div>
	),
}));

import { PeopleConversation } from "./people-conversation.tsx";

const me = { memberId: "me", kind: "person" as const, handle: "me", displayName: "Me", avatarUrl: null };
const direct = (id: string, peer: Conversation["members"][number]): Conversation => ({
	id,
	kind: "direct",
	title: null,
	members: [me, peer],
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
});
const friend = direct("friend", {
	memberId: "chen",
	kind: "person",
	handle: "chen",
	displayName: "Chen",
	avatarUrl: null,
});
const friendBot = direct("friend-bot", {
	memberId: "chen-bot",
	kind: "bot",
	handle: "chen-bot",
	displayName: "Ink",
	avatarUrl: null,
	botOwner: { handle: "chen", displayName: "Chen", avatarUrl: null },
});

function open(id: string, onSwitch = vi.fn()) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<PeopleConversation conversationId={id} onSwitch={onSwitch} onAddFriend={vi.fn()} disconnected={false} />
		</I18nextProvider>,
	);
}

test("a friend's Bot cannot be opened through a People URL", () => {
	state.items = [friend, friendBot];
	state.pair = { person: friend, bot: friendBot };
	open("friend-bot");
	expect(screen.getByText("Can’t chat right now")).toBeVisible();
	expect(screen.queryByTestId("caption")).not.toBeInTheDocument();
});

test("a person's chat explains main Bot visibility without switching into their Bot", () => {
	state.items = [friend, friendBot];
	state.pair = { person: friend, bot: friendBot };
	open("friend");
	expect(screen.getByTestId("caption")).toHaveTextContent("Both main assistants can read this chat but won’t join in.");
	expect(screen.queryByRole("button", { name: "Chat with Ink" })).not.toBeInTheDocument();
});

test("a stranger's Bot does not expose their profile through People", () => {
	const strangerBot = direct("stranger", {
		memberId: "river-bot",
		kind: "bot",
		handle: "river-bot",
		displayName: "Rivulet",
		avatarUrl: null,
		botOwner: { handle: "river", displayName: "River", avatarUrl: null },
	});
	state.items = [strangerBot];
	state.pair = null;
	open("stranger");
	expect(screen.getByText("Can’t chat right now")).toBeVisible();
	expect(screen.queryByText("River")).not.toBeInTheDocument();
	expect(screen.queryByRole("button", { name: /add friend/i })).not.toBeInTheDocument();
});
