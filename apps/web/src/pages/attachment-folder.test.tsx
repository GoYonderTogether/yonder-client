// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { checkPreviewImage, savePreviewImage } from "../lib/image-preview-download.ts";
import { invokeLocalFiles } from "../lib/local-files.ts";
import { downloadAttachment } from "../preview/attachment-preview.tsx";
import { AttachmentFolder } from "./attachment-folder.tsx";

vi.mock("../lib/image-preview-download.ts", () => ({
	supportsImagePreviewDownload: () => true,
	savePreviewImage: vi.fn(),
	checkPreviewImage: vi.fn(),
}));
vi.mock("../lib/local-files.ts", () => ({
	useLocalFilesContext: () => ({ deviceId: "here" }),
	invokeLocalFiles: vi.fn(),
}));
vi.mock("../preview/preview-i18n.ts", () => ({ usePreviewTranslation: () => () => "在文件夹中显示" }));

function Card({ local = false }: { local?: boolean }) {
	const card = useRef<HTMLDivElement>(null);
	return (
		<div data-testid="card" ref={card}>
			<AttachmentFolder
				card={card}
				target={local ? { connectionId: "local", path: "~/Yonder/abc/test.zip" } : { id: "file" }}
			/>
		</div>
	);
}
afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.resetAllMocks();
});

it.each(["report.zip", "snow.png"])("reveals the actual saved copy of %s only after download", async (name) => {
	const saved = { name: `copy-${name}`, inode: "121" };
	vi.mocked(savePreviewImage).mockResolvedValue(saved);
	vi.mocked(checkPreviewImage).mockResolvedValue(true);
	render(<Card />);
	const card = screen.getByTestId("card");
	fireEvent.mouseEnter(card);
	expect(screen.queryByRole("button")).toBeNull();
	expect(checkPreviewImage).not.toHaveBeenCalled();
	downloadAttachment({ id: "file", name, mimeType: "application/octet-stream", blob: new Blob(["file"]) });
	const button = await screen.findByRole("button");
	expect(checkPreviewImage).toHaveBeenCalledWith(saved, false);
	fireEvent.click(button);
	expect(checkPreviewImage).toHaveBeenCalledWith(saved, true);
	fireEvent.mouseLeave(card);
	expect(screen.queryByRole("button")).toBeNull();
	vi.mocked(checkPreviewImage).mockResolvedValue(false);
	fireEvent.mouseEnter(card);
	await waitFor(() => expect(checkPreviewImage).toHaveBeenCalledTimes(3));
	expect(screen.queryByRole("button")).toBeNull();
});
it("checks a local AI copy again on click and hides a missing copy", async () => {
	vi.mocked(invokeLocalFiles).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
	render(<Card local />);
	fireEvent.mouseEnter(screen.getByTestId("card"));
	fireEvent.click(await screen.findByRole("button"));
	expect(invokeLocalFiles).toHaveBeenLastCalledWith(
		"check_local_chat_copy",
		expect.objectContaining({ connectionId: "local", reveal: true }),
	);
	await waitFor(() => expect(screen.queryByRole("button")).toBeNull());
});
