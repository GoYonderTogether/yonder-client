// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MessageAttachments } from "./message-attachments.tsx";

const state = vi.hoisted(() => ({ read: vi.fn(), check: vi.fn(), save: vi.fn(), load: vi.fn(), source: vi.fn() }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	readChatCache: state.read,
}));
vi.mock("../lib/chat-file-picker.ts", () => ({ checkChatSource: state.source }));
vi.mock("../lib/image-preview-download.ts", () => ({
	supportsImagePreviewDownload: () => true,
	savePreviewImage: state.save,
	checkPreviewImage: state.check,
}));
vi.mock("../preview/use-attachment-blob.ts", () => ({
	useAttachmentBlob: () => ({ owner: "alice", loadWithProgress: state.load, loadCached: vi.fn() }),
}));
vi.mock("../preview/preview-i18n.ts", () => ({ usePreviewTranslation: () => (key: string) => key }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const file = { id: "a", kind: "file" as const, name: "test.zip", mimeType: "application/zip", size: 100 };
afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.resetAllMocks();
});
it("keeps the transfer visible after hover, then reveals or offers to download again", async () => {
	state.read.mockResolvedValue(undefined);
	let finish!: (blob: Blob) => void;
	state.load.mockImplementation(
		(progress: (count: number) => void) =>
			new Promise<Blob>((resolve) => {
				finish = resolve;
				progress(62);
			}),
	);
	const saved = { name: "test (1).zip", inode: "2" };
	state.save.mockResolvedValue(saved);
	state.check.mockResolvedValue(true);
	const { container } = render(<MessageAttachments attachments={[file]} />);
	const card = container.querySelector(".message-attachment");
	if (!card) throw new Error("Missing card");
	fireEvent.mouseEnter(card);
	fireEvent.click(await screen.findByTitle("download"));
	fireEvent.mouseLeave(card);
	expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "62");
	expect(card).toHaveTextContent("62%");
	expect(state.save).not.toHaveBeenCalled();
	await act(async () => finish(new Blob(["a"])));
	expect(screen.queryByRole("progressbar")).toBeNull();
	fireEvent.mouseEnter(card);
	fireEvent.click(await screen.findByTitle("revealFolder"));
	expect(state.check).toHaveBeenCalledWith(saved, true);
	state.check.mockResolvedValue(false);
	fireEvent.focus(window);
	await screen.findByTitle("downloadAgain");
	expect(card).toHaveTextContent("missingCopy");
	expect(state.load).toHaveBeenCalledOnce();
});
it("never downloads an expired file but can still locate a verified original", async () => {
	state.read.mockResolvedValue("source");
	state.source.mockResolvedValue(false);
	const { container } = render(<MessageAttachments self attachments={[{ ...file, expiredAt: "2026-10-01" }]} />);
	const card = container.querySelector(".message-attachment");
	if (!card) throw new Error("Missing card");
	fireEvent.mouseEnter(card);
	await waitFor(() => expect(state.source).toHaveBeenCalledWith("source", false));
	expect(card).toHaveTextContent("fileExpired");
	expect(container.querySelector(".message-attachment-folder")).toBeNull();
	state.source.mockResolvedValue(true);
	fireEvent.focus(window);
	fireEvent.click(await screen.findByTitle("revealFolder"));
	expect(state.source).toHaveBeenCalledWith("source", true);
	expect(state.load).not.toHaveBeenCalled();
});
