// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryStorage, DataProvider } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { AssetChat } from "./asset-chat.tsx";
import { discoveryDraft } from "./discovery.ts";

const mock = vi.hoisted(() => ({ read: vi.fn(), enqueue: vi.fn(), write: vi.fn(async () => {}), close: vi.fn() }));
const owner = { id: "owner", displayName: "Me", kind: "person" };
const bot = { id: "bot", displayName: "Yonder Bot", kind: "bot", ownerId: "owner", isDefault: true };
const conversation = {
	id: "primary",
	kind: "direct",
	isPrimary: true,
	members: [owner, bot].map((m) => ({ ...m, memberId: m.id })),
	unreadCount: 0,
};
const history = {
	pages: [
		{
			items: [
				{
					id: "one",
					conversationId: "primary",
					senderKind: "person",
					senderId: "owner",
					type: "text",
					body: "去老街拍照",
					createdAt: "2026-03-01T08:30:00Z",
					attachments: [],
				},
			],
		},
	],
};
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	usePerson: () => owner,
	useBot: () => bot,
	useConversations: () => ({ data: { items: [conversation] } }),
	useMessages: () => ({ data: history }),
	useSendMessage: () => ({ enqueue: mock.enqueue }),
	readChatCache: mock.read,
	writeChatCache: mock.write,
}));
function show(readOnly: boolean) {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response("{}", { status: 401 })),
	);
	const router = createMemoryRouter(
		[{ path: "*", element: <AssetChat conversationId="primary" readOnly={readOnly} close={mock.close} /> }],
		{ initialEntries: ["/my-assets"] },
	);
	render(
		<DataProvider baseUrl="" appVersion="test" clientKind="web" storage={createMemoryStorage()}>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<RouterProvider router={router} />
			</I18nextProvider>
		</DataProvider>,
	);
	return router;
}
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});
test("the preview uses the chat header and log without the workspace, composer or route changes", async () => {
	const router = show(true);
	expect(screen.getByRole("log")).toHaveTextContent("去老街拍照");
	expect(document.querySelector("[data-chat-agent-avatar]")).toBeVisible();
	expect(screen.getByRole("button", { name: "查找聊天记录" })).toBeVisible();
	expect(screen.queryByText("事情")).toBeNull();
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(mock.read).not.toHaveBeenCalled();
	await act(async () => {
		await router.navigate("/tasks");
	});
	expect(router.state.location.pathname).toBe("/my-assets");
	fireEvent.click(screen.getByRole("button", { name: "返回" }));
	expect(mock.close).toHaveBeenCalledOnce();
	router.dispose();
});
test("the original composer sends the primary draft with its bound skill once", async () => {
	mock.read.mockResolvedValue(
		discoveryDraft(undefined, "翻翻相册", [
			{ name: "personal-discovery", id: "skill", source: "platform", enabled: true, displayNameZh: "个人发现" },
		]),
	);
	const router = show(false);
	const editor = await screen.findByDisplayValue("/个人发现 翻翻相册");
	expect(mock.read).toHaveBeenCalledWith("draft:owner:primary");
	expect(mock.enqueue).not.toHaveBeenCalled();
	fireEvent.keyDown(editor, { key: "Enter", isComposing: true });
	expect(mock.enqueue).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "发送" }));
	await waitFor(() => expect(mock.enqueue).toHaveBeenCalledOnce());
	expect(mock.enqueue.mock.calls[0]?.[0]).toMatchObject({ skillIds: ["skill"], body: "/个人发现 翻翻相册" });
	expect(router.state.location.pathname).toBe("/my-assets");
	router.dispose();
});
