// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import type { Conversation } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { ConversationEntry } from "./conversation-row.tsx";

const i18n = createI18n("en");

const strangerBot: Conversation = {
	id: "stranger",
	kind: "direct",
	title: null,
	members: [
		{ memberId: "me", kind: "person", handle: "me", displayName: "Me", avatarUrl: null },
		{
			memberId: "river-bot",
			kind: "bot",
			handle: "river-bot",
			displayName: "Rivulet",
			avatarUrl: null,
			botOwner: { handle: "river", displayName: "River", avatarUrl: null },
		},
	],
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
};

function row(ownerOfBot: boolean) {
	return render(
		<I18nextProvider i18n={i18n}>
			<ConversationEntry
				conversation={strangerBot}
				current={null}
				personId="me"
				bot={undefined}
				contacts={[]}
				locale="en"
				actions={[]}
				t={i18n.t}
				ownerOfBot={ownerOfBot}
				onOpen={vi.fn()}
			/>
		</I18nextProvider>,
	);
}

test("a stranger's Bot row is the owner: the owner's name, no handle or Bot tag, the Bot as the badge", () => {
	const { container } = row(true);
	expect(screen.getByText("River")).toBeInTheDocument();
	expect(screen.queryByText("Rivulet")).not.toBeInTheDocument();
	expect(screen.queryByText(/@river/)).not.toBeInTheDocument();
	expect(container.querySelector("[data-visit-avatar-overlay]")).not.toBeNull();
});

test("without the owner treatment the Bot keeps its own name", () => {
	row(false);
	expect(screen.getByText("Rivulet")).toBeInTheDocument();
});
