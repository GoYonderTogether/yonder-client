// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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

test("a friend's Bot half is titled with the person, captioned with the Bot, and toggles to the person", () => {
	state.items = [friend, friendBot];
	state.pair = { person: friend, bot: friendBot };
	const onSwitch = vi.fn();
	open("friend-bot", onSwitch);
	expect(screen.queryByRole("radio")).not.toBeInTheDocument();
	expect(screen.getByTestId("title")).toHaveTextContent("Chen");
	expect(screen.getByTestId("caption")).toHaveTextContent("Ink · AI");
	fireEvent.click(screen.getByRole("button", { name: "Chat with Chen" }));
	expect(onSwitch).toHaveBeenCalledWith("friend");
});

test("a friend's person half has no caption and toggles to the Bot", () => {
	state.items = [friend, friendBot];
	state.pair = { person: friend, bot: friendBot };
	const onSwitch = vi.fn();
	open("friend", onSwitch);
	expect(screen.getByTestId("caption")).toBeEmptyDOMElement();
	fireEvent.click(screen.getByRole("button", { name: "Chat with Ink" }));
	expect(onSwitch).toHaveBeenCalledWith("friend-bot");
});

test("a stranger's Bot is titled with its owner, has no toggle, and keeps Add friend", () => {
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
	expect(screen.getByTestId("title")).toHaveTextContent("River");
	expect(screen.getByTestId("caption")).toHaveTextContent("Rivulet · AI");
	expect(screen.queryByRole("button", { name: /^Chat with/ })).not.toBeInTheDocument();
	expect(screen.getByRole("button", { name: /add friend/i })).toBeInTheDocument();
});
