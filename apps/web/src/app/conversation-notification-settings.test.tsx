// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { Conversation } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { ConversationNotificationSettings } from "./conversation-notification-settings.tsx";

const spies = vi.hoisted(() => ({ mutate: vi.fn(), preferences: vi.fn() }));
vi.mock("@yonder/ui-data", () => ({
	useSetConversationMuted: (id: string) => {
		spies.preferences(id);
		return { mutate: spies.mutate };
	},
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const person = { memberId: "owner", kind: "person", handle: "user", displayName: "User", avatarUrl: null } as const;
const bot = { ...person, memberId: "bot", kind: "bot" } as const;
const base: Conversation = {
	id: "chat",
	kind: "direct",
	title: null,
	members: [person, { ...person, memberId: "peer" }],
	lastMessageAt: null,
	unreadCount: 0,
	muted: true,
	pinned: false,
	version: 1,
};

test.each([
	{ ...base, isPrimary: true, members: [] },
	{ ...base, members: [person, bot] },
	{ ...base, members: [bot, person] },
])("Bot conversations have no mute operation, even with a persisted mute", (conversation) => {
	spies.preferences.mockClear();
	render(<ConversationNotificationSettings conversation={conversation} />);
	expect(screen.queryByRole("switch")).toBeNull();
	expect(spies.preferences).not.toHaveBeenCalled();
	expect(conversation.muted).toBe(true);
});

test.each([base, { ...base, kind: "group" as const, members: [person, bot] }])(
	"human direct and group conversation mute still works",
	(conversation) => {
		spies.mutate.mockClear();
		render(<ConversationNotificationSettings conversation={conversation} />);
		const control = screen.getByRole("switch");
		expect(control).toHaveAttribute("aria-checked", "true");
		fireEvent.click(control);
		expect(spies.mutate).toHaveBeenCalledWith(false);
	},
);
