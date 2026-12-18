// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Attachment } from "@yonder/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getAttachmentDownloadItem, MessageAttachments } from "../pages/message-attachments.tsx";
import { AttachmentReader } from "./attachment-preview.tsx";

const { cached, fetchContent } = vi.hoisted(() => ({
	cached: new Map<string, Blob>(),
	fetchContent: vi.fn(),
}));

vi.mock("@yonder/ui-data", () => ({
	useApi: () => api,
	usePerson: () => ({ id: "me" }),
	chatCacheGeneration: () => 0,
	onMediaInvalidated: () => () => {},
	loadMedia: async (
		_owner: string,
		{ attachmentId }: { attachmentId: string },
		variant: "thumb" | "original",
		download?: { sign: () => Promise<{ url: string | null }>; local: () => Promise<Blob> },
	) => {
		const key = `${variant}:${attachmentId}`;
		const existing = cached.get(key) ?? cached.get(attachmentId);
		if (existing) return { blob: existing };
		if (!download) return;
		expect(await download.sign()).toEqual({ url: null });
		const blob = await download.local();
		cached.set(key, blob);
		return { blob };
	},
}));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string) => (key === "landingPage.nav.download" ? "Download" : key),
		i18n: { resolvedLanguage: "en" },
	}),
}));
vi.mock("../lib/image-display.ts", () => ({
	ensureDisplayBlob: async (blob: Blob) => blob,
}));

const api = { attachmentContent: fetchContent, attachmentDownload: vi.fn().mockResolvedValue({ url: null }) };
const file: Attachment = { id: "report", name: "report.txt", kind: "file", mimeType: "text/plain", size: 4096 };
const first: Attachment = { ...file, id: "first", name: "first.png", mimeType: "image/png" };
const second: Attachment = { ...first, id: "second", name: "second.png" };
const download = vi.fn<(name: string, url: string) => void>();

beforeEach(() => {
	cached.clear();
	fetchContent.mockReset();
	api.attachmentDownload.mockClear();
	download.mockClear();
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.stubGlobal(
		"matchMedia",
		vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
	);
	vi.stubGlobal(
		"URL",
		class extends URL {
			static createObjectURL(blob: Blob) {
				return `blob:original-${blob.size}`;
			}
			static revokeObjectURL() {}
		},
	);
	vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
		download(this.download, this.href);
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function item(name: string) {
	const target = screen.getByText(name);
	const row = getAttachmentDownloadItem(target);
	if (!row) throw new Error("Missing attachment download row");
	return row;
}

test("resolves a download row only for a registered tile or its descendants", () => {
	render(<MessageAttachments attachments={[file]} />);
	const target = screen.getByText(file.name);
	expect(getAttachmentDownloadItem(target)).toMatchObject({ id: "download", label: "Download" });
	expect(getAttachmentDownloadItem(target.closest("[data-attachment-id]"))).toBe(item(file.name));
	expect(getAttachmentDownloadItem(document.createElement("div"))).toBeUndefined();
	expect(getAttachmentDownloadItem(null)).toBeUndefined();
});

test("downloads cached original bytes without fetching", async () => {
	cached.set(file.id, new Blob(["cached"]));
	render(<MessageAttachments attachments={[file]} />);
	await act(item(file.name).run);
	expect(download).toHaveBeenCalledExactlyOnceWith(file.name, "blob:original-6");
	expect(fetchContent).not.toHaveBeenCalled();
	expect(api.attachmentDownload).not.toHaveBeenCalled();
});

test("fetches an uncached original before downloading it", async () => {
	fetchContent.mockResolvedValue(new Blob(["remote original"]));
	render(<MessageAttachments attachments={[file]} />);
	await act(item(file.name).run);
	expect(fetchContent).toHaveBeenCalledExactlyOnceWith(file.id);
	expect(download).toHaveBeenCalledExactlyOnceWith(file.name, "blob:original-15");
});

test.each([file, first])("failed fetch for $name exposes the tile's retry state", async (attachment) => {
	fetchContent.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(new Blob(["retry"]));
	render(<MessageAttachments attachments={[attachment]} />);
	const target = screen.getByRole("button", { name: `Open ${attachment.name}` });
	const row = getAttachmentDownloadItem(target);
	if (!row) throw new Error("Missing attachment download row");
	await act(row.run);
	expect(download).not.toHaveBeenCalled();
	expect(screen.getByText("chat.attachmentFailed · app.retry")).toBeInTheDocument();
	await act(row.run);
	expect(fetchContent).toHaveBeenCalledTimes(2);
	expect(download).toHaveBeenCalledExactlyOnceWith(attachment.name, "blob:original-5");
	expect(screen.queryByText("chat.attachmentFailed · app.retry")).toBeNull();
});

test("right-click bubbles and downloading from the second image uses only its original", async () => {
	const contextMenu = vi.fn();
	fetchContent.mockResolvedValue(new Blob(["second"]));
	render(
		<div ref={(node) => node?.addEventListener("contextmenu", contextMenu)}>
			<MessageAttachments attachments={[first, second]} />
		</div>,
	);
	const target = screen.getByRole("button", { name: "Open second.png" });
	expect(fireEvent.contextMenu(target)).toBe(true);
	expect(contextMenu).toHaveBeenCalledTimes(1);
	await act(getAttachmentDownloadItem(target)?.run ?? (() => Promise.reject(new Error("Missing action"))));
	expect(fetchContent).toHaveBeenCalledExactlyOnceWith(second.id);
	expect(api.attachmentDownload).toHaveBeenCalledExactlyOnceWith(second.id, "original");
	expect(download).toHaveBeenCalledExactlyOnceWith(second.name, "blob:original-6");
});

test("swipe and arrow keys switch images in the same reader and history entry", async () => {
	fetchContent.mockResolvedValue(new Blob(["image"]));
	render(<MessageAttachments attachments={[first, file, second]} />);
	fireEvent.click(screen.getByRole("button", { name: "Open first.png" }));
	const dialog = await screen.findByRole("dialog", { name: "Preview first.png" });
	const historyEntry = history.state.attachmentPreview;
	const image = await within(dialog).findByRole("img", { name: first.name });
	expect(within(dialog).getByRole("button", { name: "Previous image" })).toHaveAttribute("aria-disabled", "true");
	expect(within(dialog).queryByText("1 / 2")).toBeNull();
	expect(fireEvent.contextMenu(image)).toBe(true);
	fireEvent.pointerDown(image, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 210, clientY: 100 });
	fireEvent.pointerMove(image, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 120, clientY: 100 });
	fireEvent.pointerUp(image, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 120, clientY: 100 });
	await within(dialog).findByRole("img", { name: second.name });
	expect(within(dialog).getByRole("button", { name: "Next image" })).toHaveAttribute("aria-disabled", "true");
	expect(history.state.attachmentPreview).toBe(historyEntry);
	fireEvent.keyDown(dialog, { key: "ArrowRight" });
	expect(within(dialog).getByRole("button", { name: "Next image" })).toHaveAttribute("aria-disabled", "true");
	fireEvent.keyDown(dialog, { key: "ArrowLeft" });
	await within(dialog).findByRole("img", { name: first.name });
	expect(fetchContent.mock.calls).toEqual([[first.id], [second.id]]);
	fireEvent.click(within(dialog).getByTitle("Close preview"));
	await waitFor(() => expect(dialog).not.toBeInTheDocument());
});

test("a folded group withholds other thumbnails and still opens all originals in order", async () => {
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(private readonly callback: IntersectionObserverCallback) {}
			observe(target: Element) {
				this.callback(
					[{ target, isIntersecting: true }] as IntersectionObserverEntry[],
					this as unknown as IntersectionObserver,
				);
			}
			disconnect() {}
		},
	);
	const third = { ...first, id: "third", name: "third.png" };
	cached.set(`original:${second.id}`, new Blob(["cached image"]));
	fetchContent.mockResolvedValue(new Blob(["fetched image"]));
	render(<MessageAttachments attachments={[first, file, second, third]} self />);

	const openLabels = () => screen.getAllByRole("button", { name: /^Open / }).map((el) => el.getAttribute("aria-label"));
	const toggle = screen.getByRole("button", { name: "chat.expandImages" });
	expect(toggle).toHaveAttribute("aria-expanded", "false");
	expect(openLabels()).toEqual(["Open first.png", "Open report.txt"]);
	await waitFor(() => expect(api.attachmentDownload).toHaveBeenCalledExactlyOnceWith(first.id, "thumb"));

	fireEvent.click(screen.getByRole("button", { name: "Open first.png" }));
	const dialog = await screen.findByRole("dialog", { name: "Preview first.png" });
	expect(within(dialog).queryByText(/^[1-3] \/ 3$/)).not.toBeInTheDocument();
	expect(within(dialog).getByRole("button", { name: "Previous image" })).toHaveAttribute("aria-disabled", "true");
	fireEvent.keyDown(dialog, { key: "ArrowRight" });
	await within(dialog).findByRole("img", { name: second.name });
	fireEvent.keyDown(dialog, { key: "ArrowRight" });
	await within(dialog).findByRole("img", { name: third.name });
	expect(within(dialog).getByRole("button", { name: "Next image" })).toHaveAttribute("aria-disabled", "true");
	expect(api.attachmentDownload.mock.calls).toEqual([
		[first.id, "thumb"],
		[first.id, "original"],
		[third.id, "original"],
	]);
	fireEvent.click(within(dialog).getByTitle("Close preview"));
	await waitFor(() => expect(dialog).not.toBeInTheDocument());
	expect(toggle).toHaveAttribute("aria-expanded", "false");

	fireEvent.click(toggle);
	expect(toggle).toHaveAccessibleName("chat.collapseImages");
	expect(openLabels()).toEqual(["Open first.png", "Open report.txt", "Open second.png", "Open third.png"]);
	await waitFor(() => expect(api.attachmentDownload).toHaveBeenCalledWith(second.id, "thumb"));
	expect(api.attachmentDownload).toHaveBeenCalledWith(third.id, "thumb");
	fireEvent.click(screen.getByRole("button", { name: "Open third.png" }));
	const expandedViewer = await screen.findByRole("dialog", { name: "Preview third.png" });
	expect(within(expandedViewer).getByRole("button", { name: "Next image" })).toHaveAttribute("aria-disabled", "true");
	fireEvent.click(within(expandedViewer).getByTitle("Close preview"));
	await waitFor(() => expect(expandedViewer).not.toBeInTheDocument());
	expect(toggle).toHaveAttribute("aria-expanded", "true");
	fireEvent.click(toggle);
	expect(openLabels()).toEqual(["Open first.png", "Open report.txt"]);
});

test("fullscreen keeps the same gallery and Back entry while the pane loads another image", async () => {
	const move = vi.fn();
	const pane = (item: Attachment, blob?: Blob) => (
		<AttachmentReader
			file={{ ...item, blob }}
			pending="loading original"
			imageNavigation={{ galleryId: "pair", canPrevious: item === second, canNext: item === first, move }}
		/>
	);
	const { rerender } = render(pane(first, new Blob(["a"])));
	fireEvent.load(await screen.findByRole("img", { name: first.name }));
	fireEvent.click(screen.getByRole("button", { name: "View tools" }));
	fireEvent.click(screen.getByRole("button", { name: "View fullscreen" }));
	const dialog = await screen.findByRole("dialog", { name: "Preview first.png" });
	const token = history.state.attachmentPreview;
	fireEvent.keyDown(dialog, { key: "ArrowRight" });
	expect(move).toHaveBeenCalledExactlyOnceWith(1);
	rerender(pane(second));
	expect(within(dialog).getByText("loading original")).toBeInTheDocument();
	rerender(pane(second, new Blob(["b"])));
	const img = await within(dialog).findByRole("img", { name: second.name });
	expect(history.state.attachmentPreview).toBe(token);
	fireEvent.pointerDown(img, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 100, clientY: 100 });
	fireEvent.pointerUp(img, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 200, clientY: 100 });
	expect(move).toHaveBeenLastCalledWith(-1);
	fireEvent.keyDown(dialog, { key: "Escape" });
	await waitFor(() => expect(dialog).not.toBeInTheDocument());
	expect(screen.getByRole("img", { name: second.name })).toBeInTheDocument();
});

test("image toolbar stays collapsed by default and collapses on Escape or clicking outside", async () => {
	render(<AttachmentReader file={{ ...first, blob: new Blob(["a"]) }} />);
	const img = await screen.findByRole("img", { name: first.name });
	expect(screen.queryByRole("button", { name: "Zoom in" })).toBeNull();
	const toggle = screen.getByRole("button", { name: "View tools" });
	expect(toggle).toHaveAttribute("aria-expanded", "false");

	fireEvent.click(toggle);
	expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Rotate clockwise" })).toBeInTheDocument();

	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByRole("button", { name: "Zoom in" })).toBeNull();
	expect(screen.getByRole("button", { name: "View tools" })).toBeInTheDocument();

	fireEvent.click(screen.getByRole("button", { name: "View tools" }));
	expect(screen.getByRole("button", { name: "Fit to window" })).toBeInTheDocument();
	fireEvent.pointerDown(img);
	expect(screen.queryByRole("button", { name: "Fit to window" })).toBeNull();
});
