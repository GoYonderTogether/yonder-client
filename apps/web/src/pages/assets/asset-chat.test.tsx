// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssetChat } from "./asset-chat.tsx";
import { discoveryDraft } from "./discovery.ts";

const mock = vi.hoisted(() => ({
	history: vi.fn(),
	write: vi.fn(async () => {}),
	read: vi.fn(),
	enqueue: vi.fn(),
	send: vi.fn(),
	file: vi.fn(),
	load: vi.fn(),
	download: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (load) => ({
	...(await load<typeof import("@yonder/ui-data")>()),
	usePerson: () => ({ id: "owner" }),
	useApi: () => ({}),
	useMessages: mock.history,
	useSendMessage: mock.send,
	useMemoryFile: mock.file,
	chatCacheGeneration: () => 1,
	readChatCache: mock.read,
	writeChatCache: mock.write,
}));
vi.mock("../../preview/use-attachment-blob.ts", () => ({ useAttachmentBlob: () => ({ load: mock.load }) }));
vi.mock("../../preview/attachment-preview.tsx", () => ({ downloadAttachment: mock.download }));
vi.mock("../bot-motion.tsx", () => ({ BotMotion: () => null }));
vi.mock("../connector-request-card.tsx", () => ({
	ConnectorRequestCard: ({ id }: { id: string }) => <button type="button">授权 {id}</button>,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const message = {
	id: "one",
	conversationId: "primary",
	senderKind: "person",
	type: "text",
	body: "去老街拍照",
	createdAt: "2026-03-01T08:30:00Z",
	attachments: [],
};
function history(...items: unknown[]) {
	return { data: { pages: [{ items }] } };
}
beforeEach(() => {
	HTMLDialogElement.prototype.showModal = function () {
		this.setAttribute("open", "");
	};
	mock.history.mockReturnValue(history(message));
	mock.send.mockReturnValue({ enqueue: mock.enqueue });
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});
describe("asset chat", () => {
	it("reads messages and citations in place without mounting write controls or active links", () => {
		const close = vi.fn();
		mock.history.mockImplementation((id: string) =>
			id === "other"
				? history({ ...message, conversationId: id, id: "prior", body: "在图书馆见面" })
				: history(
						message,
						{
							...message,
							id: "bot",
							senderKind: "bot",
							body: "见 [设置](/ai) 和 [详情](https://example.org)",
							connectorRequestId: "grant",
							run: {
								activity: [
									{
										memorySources: [
											{ title: "笔记", path: "/notes/a.md" },
											{ title: "原话", conversationId: "other", messageId: "prior" },
										],
									},
								],
							},
						},
						{ ...message, id: "deleted", body: "已撤回", recalled: true },
						{ ...message, id: "outside", body: "其他会话", conversationId: "elsewhere" },
					),
		);
		mock.file.mockReturnValue({ data: { content: "笔记正文 [链接](/settings)" } });
		const { container } = render(<AssetChat conversationId="primary" readOnly close={close} />);
		expect(screen.queryByText("已撤回")).toBeNull();
		expect(screen.queryByText("其他会话")).toBeNull();
		expect(container.querySelector("textarea")).toBeNull();
		expect(screen.queryByText("授权 grant")).toBeNull();
		expect(mock.send).not.toHaveBeenCalled();
		expect(mock.read).not.toHaveBeenCalled();
		fireEvent.click(screen.getByText(/查看来源/));
		fireEvent.click(screen.getByText(/1. 笔记/));
		expect(mock.file).toHaveBeenCalledWith("/notes/a.md");
		expect(screen.getByText(/笔记正文/)).toBeTruthy();
		expect(container.querySelector("a")).toBeNull();
		fireEvent.click(screen.getByText(/2. 原话/));
		expect(screen.getByText("在图书馆见面")).toBeTruthy();
		fireEvent.change(screen.getByLabelText("搜索聊天记录"), { target: { value: "拍照" } });
		expect(screen.getByText("去老街拍照")).toBeTruthy();
		expect(screen.queryByText(/查看来源/)).toBeNull();
		fireEvent.click(screen.getByText("返回"));
		expect(close).toHaveBeenCalledOnce();
		expect(mock.write).not.toHaveBeenCalled();
	});

	it("opens a reply in place and never resolves missing or recalled quotes", () => {
		mock.history.mockReturnValue(
			history(
				message,
				{ ...message, id: "two", body: "回复", replyTo: { id: "one", snippet: "去老街" } },
				{
					...message,
					id: "three",
					body: "再回复",
					replyToId: "one",
					replyTo: { id: "one", snippet: "已撤回", recalled: true },
				},
				{
					...message,
					id: "four",
					body: "再回复",
					replyToId: "one",
					replyTo: { id: "one", snippet: "丢失的消息", missing: true },
				},
			),
		);
		render(<AssetChat conversationId="primary" readOnly close={vi.fn()} />);
		expect(screen.getAllByText(/查看原文/)).toHaveLength(1);
		fireEvent.click(screen.getByText(/查看原文/));
		expect(screen.getAllByText("去老街拍照")).toHaveLength(2);
		fireEvent.click(screen.getByText(/收起原文/));
		expect(screen.getAllByText("去老街拍照")).toHaveLength(1);
	});
	it("only loads attachments on demand and reports a failed read without leaving the dialog", async () => {
		const file = { id: "file", name: "照片说明.pdf", mimeType: "application/pdf" };
		const blob = new Blob(["sample"]);
		mock.load.mockResolvedValueOnce(undefined).mockResolvedValueOnce(blob);
		mock.history.mockReturnValue(history({ ...message, body: null, attachments: [file] }));
		render(<AssetChat conversationId="primary" readOnly close={vi.fn()} />);
		expect(mock.load).not.toHaveBeenCalled();
		fireEvent.click(screen.getByText(/下载附件/));
		await screen.findByText(/附件暂不可用/);
		expect(mock.download).not.toHaveBeenCalled();
		fireEvent.click(screen.getByText(/下载附件/));
		await waitFor(() => expect(mock.download).toHaveBeenCalledWith({ ...file, blob }));
		expect(screen.queryByText(/附件暂不可用/)).toBeNull();
		expect(screen.getByRole("dialog")).toBeTruthy();
		expect(mock.write).not.toHaveBeenCalled();
	});

	it("offers more history instead of showing empty cards and pending actions in a snapshot", () => {
		const more = vi.fn();
		mock.history.mockReturnValue({
			...history(
				{ ...message, body: "", senderKind: "bot", connectorRequestId: "files" },
				{ ...message, id: "pending", body: null, streaming: true, senderKind: "bot" },
			),
			hasNextPage: true,
			fetchNextPage: more,
		});
		const { container } = render(<AssetChat conversationId="primary" readOnly close={vi.fn()} />);
		expect(container.querySelector("article")).toBeNull();
		fireEvent.click(screen.getByText("查看更早的消息"));
		expect(more).toHaveBeenCalledOnce();
	});
	it("keeps a bound draft in the primary conversation until send and renders live updates", async () => {
		mock.read.mockResolvedValue(
			discoveryDraft(undefined, "翻翻相册", [
				{ name: "personal-discovery", id: "skill", source: "platform", enabled: true, displayNameZh: "个人发现" },
			]),
		);
		const panel = <AssetChat conversationId="primary" readOnly={false} close={vi.fn()} />;
		const result = render(panel);
		const field = await screen.findByDisplayValue("/个人发现 翻翻相册");
		expect(mock.read).toHaveBeenCalledWith("draft:owner:primary");
		expect(mock.send).toHaveBeenCalledWith("primary", "owner");
		fireEvent.keyDown(field, { key: "Enter", isComposing: true });
		expect(mock.enqueue).not.toHaveBeenCalled();
		const search = screen.getByLabelText("搜索聊天记录");
		fireEvent.change(search, { target: { value: "老街" } });
		fireEvent.click(screen.getByLabelText("发送"));
		expect(search).toHaveProperty("value", "");
		await waitFor(() =>
			expect(mock.enqueue).toHaveBeenCalledWith(
				expect.objectContaining({ body: "/个人发现 翻翻相册", skillIds: ["skill"] }),
			),
		);
		const reply = { ...message, id: "reply", senderKind: "bot", streaming: true, body: "我找到了" };
		mock.history.mockReturnValue(history(message, reply));
		result.rerender(<AssetChat conversationId="primary" readOnly={false} close={vi.fn()} />);
		expect(screen.getByText("我找到了")).toBeTruthy();
		mock.history.mockReturnValue(
			history(message, { ...reply, streaming: false, body: "我找到了相册", connectorRequestId: "photos" }),
		);
		result.rerender(<AssetChat conversationId="primary" readOnly={false} close={vi.fn()} />);
		expect(screen.getByText("我找到了相册")).toBeTruthy();
		expect(screen.getByText("授权 photos")).toBeTruthy();
	});
});
