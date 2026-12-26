// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Conversation, Member } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { SidePanelProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { useProductLinks } from "../app/product-links.ts";
import { useFrameBack } from "../app/use-frame-back.ts";
import { usePageNavigation } from "../app/use-page-navigation.ts";
import { usePhoneTabs } from "../app/use-phone-tabs.ts";
import { ChatSourceContext, ChatSourceSheet } from "./chat-source-context.tsx";

interface MockMessage {
	id: string;
	conversationId: string;
	senderId: string;
	body: string | null;
	createdAt: string;
	attachments: { id: string; name: string }[];
	recalled?: { at: string; by: string } | null;
	voice?: object | null;
	meeting?: { id: string; title: string } | null;
}

const mocks = vi.hoisted(() => ({
	pages: [] as MockMessage[][],
	hasNextPage: false,
	isLoading: false,
	isFetching: false,
	isError: false,
	isFetchNextPageError: false,
	fetchNextPage: vi.fn(),
	refetch: vi.fn(),
	conversations: [] as Conversation[],
	person: { id: "me", displayName: "我", kind: "person" } as unknown as Member,
	bot: { id: "bot_1", displayName: "Yonder Bot", kind: "bot" } as unknown as Member,
}));

vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	usePerson: () => mocks.person,
	useBot: () => mocks.bot,
	useContacts: () => ({ data: { items: [] } }),
	useConversations: () => ({ data: { items: mocks.conversations } }),
	useMessages: () => ({
		data: { pages: mocks.pages.map((items) => ({ items })) },
		hasNextPage: mocks.hasNextPage,
		isLoading: mocks.isLoading,
		isFetching: mocks.isFetching,
		isError: mocks.isError,
		isFetchNextPageError: mocks.isFetchNextPageError,
		fetchNextPage: mocks.fetchNextPage,
		refetch: mocks.refetch,
	}),
	useData: () => ({
		realtime: { subscribe: () => () => {}, subscribeEvents: () => () => {}, status: "connected" },
		storage: { get: () => null, set: () => {}, remove: () => {} },
	}),
}));

beforeEach(() => {
	mocks.pages = [];
	mocks.hasNextPage = false;
	mocks.isLoading = false;
	mocks.isFetching = false;
	mocks.isError = false;
	mocks.isFetchNextPageError = false;
	mocks.fetchNextPage.mockReset();
	mocks.refetch.mockReset();
	mocks.conversations = [
		{
			id: "cnv_1",
			kind: "direct",
			title: "Yonder Bot",
			members: [
				{ memberId: "me", displayName: "我", kind: "human" },
				{ memberId: "bot_1", displayName: "Yonder Bot", kind: "bot" },
			],
		} as unknown as Conversation,
	];
});

describe("ChatSourceContext", () => {
	test("auto-paginates until the target message is loaded, highlights it, and exposes openInFullChat", async () => {
		mocks.pages = [
			[
				{
					id: "msg_2",
					conversationId: "cnv_1",
					senderId: "bot_1",
					body: "最新的回复",
					createdAt: "2026-12-22T10:05:00Z",
					attachments: [],
				},
			],
		];
		mocks.hasNextPage = true;
		const onOpenFullChat = vi.fn();

		const { rerender } = render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<SidePanelProvider value={{ open: vi.fn(), push: vi.fn(), back: vi.fn(), close: vi.fn() }}>
					<ChatSourceContext conversationId="cnv_1" messageId="msg_1" onOpenFullChat={onOpenFullChat} />
				</SidePanelProvider>
			</I18nextProvider>,
		);

		await waitFor(() => expect(mocks.fetchNextPage).toHaveBeenCalledTimes(1));
		expect(screen.getByText("正在定位原话…")).toBeVisible();

		mocks.pages = [
			mocks.pages[0] ?? [],
			[
				{
					id: "msg_1",
					conversationId: "cnv_1",
					senderId: "me",
					body: "上周提到的原话",
					createdAt: "2026-12-20T09:00:00Z",
					attachments: [],
				},
			],
		];
		mocks.hasNextPage = false;

		rerender(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<SidePanelProvider value={{ open: vi.fn(), push: vi.fn(), back: vi.fn(), close: vi.fn() }}>
					<ChatSourceContext conversationId="cnv_1" messageId="msg_1" onOpenFullChat={onOpenFullChat} />
				</SidePanelProvider>
			</I18nextProvider>,
		);

		const target = document.querySelector('[data-source-message-id="msg_1"]');
		expect(target).not.toBeNull();
		expect(target).toHaveAttribute("data-message-highlighted", "");
		expect(screen.getByText("上周提到的原话")).toBeVisible();
		expect(target?.querySelector("[data-message-jump-target]")).toBe(
			screen.getByText("上周提到的原话").closest(".message-bubble"),
		);

		fireEvent.click(screen.getByRole("button", { name: "在完整对话中打开" }));
		expect(onOpenFullChat).toHaveBeenCalledTimes(1);
	});

	test("shows unavailable notice when the cited message is not found after all pages load", () => {
		mocks.pages = [
			[
				{
					id: "msg_2",
					conversationId: "cnv_1",
					senderId: "bot_1",
					body: "其他消息",
					createdAt: "2026-12-22T10:05:00Z",
					attachments: [],
				},
			],
		];
		mocks.hasNextPage = false;

		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<ChatSourceContext
					conversationId="cnv_1"
					messageId="msg_missing"
					onOpenFullChat={vi.fn()}
					showTitleAction={false}
				/>
			</I18nextProvider>,
		);

		expect(screen.getByText("该消息不可用")).toBeVisible();
		expect(screen.getByText("其他消息")).toBeVisible();
	});
});

describe("ChatSourceSheet", () => {
	test("renders mobile bottom sheet and closes before invoking openFullChat", () => {
		mocks.pages = [
			[
				{
					id: "msg_1",
					conversationId: "cnv_1",
					senderId: "bot_1",
					body: "出处内容",
					createdAt: "2026-12-22T10:00:00Z",
					attachments: [],
				},
			],
		];
		const onClose = vi.fn();
		const openFullChat = vi.fn();
		const order: string[] = [];
		onClose.mockImplementation(() => order.push("close"));
		openFullChat.mockImplementation(() => order.push("open"));

		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<ChatSourceSheet request={{ conversationId: "cnv_1", messageId: "msg_1", openFullChat }} onClose={onClose} />
			</I18nextProvider>,
		);

		expect(screen.getByText("出处内容")).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "去对话中继续聊" }));
		expect(order).toEqual(["close", "open"]);
	});
});

function IntegrationHarness({
	onOpenChatSource,
}: {
	onOpenChatSource: (request: {
		conversationId: string;
		messageId?: string | undefined;
		openFullChat: () => void;
	}) => void;
}) {
	const links = useProductLinks(
		"/memory",
		undefined,
		(id) => (id === "cnv_1" ? "/ai" : undefined),
		null,
		onOpenChatSource,
	);
	const navigation = usePageNavigation("/memory");
	const tabs = usePhoneTabs(navigation, true, false);
	const back = useFrameBack({ navigation, tabs, tab: "ai", tabLocation: "/ai", splitMe: false, search: "" });
	return (
		<>
			<button type="button" onClick={() => links.open({ conversation: "cnv_1", message: "msg_1" }, "entry_1")}>
				Open source
			</button>
			<button type="button" onClick={back}>
				Frame back
			</button>
		</>
	);
}

describe("useProductLinks and useFrameBack integration", () => {
	test("invokes onOpenChatSource instead of switching route until openFullChat is called", async () => {
		const captured: { conversationId: string; messageId?: string | undefined; openFullChat: () => void }[] = [];

		const router = createMemoryRouter(
			[{ path: "*", element: <IntegrationHarness onOpenChatSource={(request) => captured.push(request)} /> }],
			{
				initialEntries: [{ pathname: "/memory", hash: "#day" }],
			},
		);
		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<RouterProvider router={router} />
			</I18nextProvider>,
		);

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Open source" }));
		});
		expect(router.state.location.pathname).toBe("/memory");
		expect(captured).toHaveLength(1);
		expect(captured[0]).toMatchObject({ conversationId: "cnv_1", messageId: "msg_1" });

		await act(async () => {
			captured[0]?.openFullChat();
		});
		expect(router.state.location).toMatchObject({
			pathname: "/ai",
			state: { fromTimeline: true, statusMessageId: "msg_1" },
		});

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Frame back" }));
		});
		expect(router.state.location).toMatchObject({
			pathname: "/memory",
			hash: "#day",
			state: { memoryEntry: "entry_1" },
		});
	});
});
