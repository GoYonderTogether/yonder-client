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

import { MemberCardView } from "../member-card.tsx";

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
const riverCard = "c_0123456789abcdef0123456789abcdef";
const contacts = [friend, other, bot];
const contactList = vi.fn(() => ({ data: { items: contacts }, isSuccess: true }));
const searchList = vi.fn((_query: string) => ({ data: { items: [stranger, remote] }, isSuccess: true }));
const pending = { id: "invite", sender: stranger, recipient: self, status: "pending" };
const requests = vi.fn((): (typeof pending)[] => []);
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
	useMemberProfile: () => ({
		isFetchedAfterMount: true,
		data: { card: remote, memberId: remote.id, relation: "none", conversationId: "e" },
	}),
	usePerson: () => self,
	useContacts: () => contactList(),
	useFriendRequests: () => ({ data: { items: requests() } }),
	useConversations: () => ({ data: { items: chats }, isSuccess: true }),
	useContactSearch: (query: string) => searchList(query),
	useContactActions: () => ({ createGroup: { mutate: createGroup }, addContact: { mutate: vi.fn() } }),
	useFriendRequestActions: () => ({ request: { mutate: request }, accept: { mutate: accept } }),
	useFriendRequest: () => ({ data: { request: { status: "pending", recipient: self, sender: stranger } } }),
	useForwardMessage: () => ({ mutateAsync: vi.fn() }),
}));

const i18n = createI18n("zh-CN");

test("friend request and consent show both users the same main Bot visibility", () => {
	const { rerender } = render(
		<I18nextProvider i18n={i18n}>
			<AddContacts initialQuery={`@${riverCard}`} onOpen={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByText(/双方主 Bot 可查聊天/)).toBeVisible();
	expect(screen.queryByText("RemoteBot")).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "添加" }));
	expect(request).toHaveBeenCalledWith("River");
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

test.each([{ items: [bot] }, { items: [friend, bot] }])(
	"with too few friends, adding a friend replaces the group form (%#)",
	({ items }) => {
		contactList.mockReturnValueOnce({ data: { items }, isSuccess: true });
		const add = vi.fn();
		render(
			<I18nextProvider i18n={i18n}>
				<CreateGroup onCreated={vi.fn()} onAddContact={add} />
			</I18nextProvider>,
		);
		expect(screen.getByText(items.length === 1 ? "还没有好友" : "再添加一位好友")).toBeVisible();
		expect(screen.queryByRole("searchbox")).toBeNull();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.queryByRole("button", { name: "完成" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "添加好友" }));
		expect(add).toHaveBeenCalledOnce();
	},
);

test("editing a submitted query removes stale actions, clearing it restores invitation", () => {
	render(
		<I18nextProvider i18n={i18n}>
			<AddContacts initialQuery={`@${riverCard}`} onOpen={vi.fn()} onInvite={vi.fn()} />
		</I18nextProvider>,
	);
	expect(searchList).toHaveBeenLastCalledWith(riverCard);
	expect(screen.getByText("River")).toBeVisible();
	const search = screen.getByRole("searchbox");
	fireEvent.change(search, { target: { value: "13800138000" } });
	expect(screen.queryByText("River")).toBeNull();
	expect(screen.queryByRole("button", { name: "添加" })).toBeNull();
	searchList.mockReturnValueOnce({ data: { items: [friend] }, isSuccess: true });
	fireEvent.click(screen.getByRole("button", { name: "搜索" }));
	expect(searchList).toHaveBeenLastCalledWith("13800138000");
	expect(screen.getByRole("button", { name: "发消息" })).toBeVisible();
	fireEvent.change(search, { target: { value: "" } });
	expect(screen.getByRole("button", { name: "邀请好友" })).toBeVisible();
	expect(screen.queryByText("Chen")).toBeNull();
});

test("search shows pending requests in the correct direction and never offers another request", () => {
	requests.mockReturnValueOnce([{ ...pending, sender: self, recipient: stranger }]);
	const view = () => (
		<I18nextProvider i18n={i18n}>
			<AddContacts initialQuery={`@${riverCard}`} onOpen={vi.fn()} />
		</I18nextProvider>
	);
	const { rerender } = render(view());
	expect(screen.getByText("已发送申请")).toBeVisible();
	expect(screen.queryByRole("button", { name: "添加" })).toBeNull();
	requests.mockReturnValueOnce([pending]);
	rerender(view());
	expect(screen.getByText(/向你发送了好友申请/)).toBeVisible();
	expect(screen.queryByRole("button", { name: "添加" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "同意" }));
	expect(accept).toHaveBeenCalledWith("invite");
});

test("group selections remain removable while a search has no results", () => {
	render(
		<I18nextProvider i18n={i18n}>
			<CreateGroup onCreated={vi.fn()} />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("checkbox", { name: "Lee" }));
	fireEvent.click(screen.getByRole("checkbox", { name: "Chen" }));
	const search = screen.getByRole("searchbox");
	fireEvent.change(search, { target: { value: "unknown" } });
	expect(screen.getByText(i18n.t("chatActions.noResults"))).toBeVisible();
	expect(screen.getByRole("button", { name: "完成（2）" })).toBeEnabled();
	fireEvent.click(screen.getByRole("button", { name: "移出 Lee" }));
	expect(screen.getByRole("button", { name: "完成（1）" })).toBeDisabled();
	fireEvent.change(search, { target: { value: "" } });
	expect(screen.getByRole("checkbox", { name: "Lee" })).not.toBeChecked();
	expect(screen.getByRole("checkbox", { name: "Chen" })).toBeChecked();
});

test("mobile group confirmation stays in the header and submits the member form", () => {
	createGroup.mockClear();
	render(
		<I18nextProvider i18n={i18n}>
			<CreateGroup mobile onCreated={vi.fn()} />
		</I18nextProvider>,
	);
	const done = screen.getByRole("button", { name: "完成" });
	expect(done.closest("header")).not.toBeNull();
	expect(done).toBeDisabled();
	fireEvent.click(screen.getByRole("checkbox", { name: "Chen" }));
	expect(done).toBeDisabled();
	fireEvent.click(screen.getByRole("checkbox", { name: "Lee" }));
	expect(done).toHaveTextContent("完成（2）");
	fireEvent.click(done);
	expect(createGroup).toHaveBeenCalledOnce();
	expect(createGroup).toHaveBeenCalledWith({ memberIds: ["Chen", "Lee"] }, expect.anything());
});

test("a remote Bot card stays readable without opening an unsupported chat", () => {
	render(
		<I18nextProvider i18n={i18n}>
			<MemberCardView
				handle={remote.handle}
				onOpenConversation={vi.fn()}
				onOpenOwner={vi.fn()}
				onOpenBot={vi.fn()}
				onOpenPrivacy={vi.fn()}
				onHome={vi.fn()}
			/>
		</I18nextProvider>,
	);
	expect(screen.getByText("RemoteBot")).toBeVisible();
	expect(screen.queryByRole("button", { name: /发消息|聊天/ })).toBeNull();
});
