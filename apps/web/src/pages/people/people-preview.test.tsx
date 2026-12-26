// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { AppNoticeProvider } from "../../features/shared/notice.tsx";
import { AddContacts } from "../chat-actions/add-contacts.tsx";
import { CreateGroup } from "../chat-actions/create-group.tsx";
import { ForwardMessageDialog } from "../forward-message-dialog.tsx";
import { FriendRequestDetail } from "../friend-requests.tsx";

vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<typeof import("@yonder/ui-shell")>()),
	PEOPLE_ENABLED: true,
}));

const person = (id: string) => ({ id, memberId: id, kind: "person", displayName: id, handle: id, avatarUrl: null });
const self = person("Me");
const friend = person("Chen");
const other = person("Lee");
const bot = { ...person("MyBot"), kind: "bot", ownerId: self.id };
const remote = { ...person("RemoteBot"), kind: "bot", ownerId: friend.id };
const stranger = person("River");
const contacts = [friend, other, bot];
const createGroup = vi.fn();
const request = vi.fn();
const accept = vi.fn();
const chats = [
	{ id: "a", title: "Chen", kind: "direct", members: [self, friend] },
	{ id: "b", title: "MyBot", kind: "direct", members: [self, bot] },
	{ id: "c", title: "Pure group", kind: "group", members: [self, friend, other] },
	{ id: "d", title: "Mixed group", kind: "group", members: [self, friend, bot] },
	{ id: "e", title: "RemoteBot", kind: "direct", members: [self, remote] },
	{ id: "f", title: "Visitor", kind: "direct", members: [self, other], visit: { role: "visitor" } },
];

vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useBot: () => bot,
	usePerson: () => self,
	useContacts: () => ({ data: { items: contacts }, isSuccess: true }),
	useConversations: () => ({ data: { items: chats }, isSuccess: true }),
	useContactSearch: () => ({ data: { items: [stranger, remote] }, isSuccess: true }),
	useContactActions: () => ({ createGroup: { mutate: createGroup }, addContact: { mutate: vi.fn() } }),
	useFriendRequestActions: () => ({ request: { mutate: request }, accept: { mutate: accept } }),
	useFriendRequest: () => ({ data: { request: { status: "pending", recipient: self, sender: stranger } } }),
	useForwardMessage: () => ({ mutateAsync: vi.fn() }),
}));

const i18n = createI18n("zh-CN");

test("friend request and consent show both users the same main Bot visibility", () => {
	const { rerender } = render(
		<I18nextProvider i18n={i18n}>
			<AddContacts initialQuery="River" onOpen={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByText(/双方主 Bot 可查聊天/)).toBeVisible();
	expect(screen.queryByText("RemoteBot")).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "添加" }));
	expect(request).toHaveBeenCalledWith("River", expect.anything());
	rerender(
		<I18nextProvider i18n={i18n}>
			<FriendRequestDetail id="request" onOpenChat={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByText(/双方主 Bot 可查聊天/)).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "同意" }));
	expect(accept).toHaveBeenCalledWith("request");
});

test("a human group needs two people and never offers a Bot", () => {
	render(
		<I18nextProvider i18n={i18n}>
			<CreateGroup onCreated={vi.fn()} onCancel={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByText(/成员主 Bot 可查群聊/)).toBeVisible();
	expect(screen.queryByRole("checkbox", { name: "MyBot" })).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("checkbox", { name: "Chen" }));
	const done = screen.getByRole("button", { name: i18n.t("app.done") });
	expect(done).toBeDisabled();
	fireEvent.click(screen.getByRole("checkbox", { name: "Lee" }));
	fireEvent.click(done);
	expect(createGroup).toHaveBeenCalledWith({ memberIds: ["Chen", "Lee"] }, expect.anything());
});

test("forwarding allows the owner's Bot and people, without visits or mixed groups", () => {
	render(
		<I18nextProvider i18n={i18n}>
			<AppNoticeProvider>
				<ForwardMessageDialog messageId="m" personId={self.id} onClose={vi.fn()} />
			</AppNoticeProvider>
		</I18nextProvider>,
	);
	expect(screen.getAllByRole("checkbox")).toHaveLength(3);
	expect(screen.getByRole("checkbox", { name: "MyBot" })).toBeVisible();
	expect(screen.getByRole("checkbox", { name: "Pure group" })).toBeVisible();
	fireEvent.click(screen.getByRole("checkbox", { name: "Chen" }));
	expect(screen.getByText(/转发会发送副本/)).toBeVisible();
});
