// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ApiError } from "@yonder/api-client";
import type { Attachment } from "@yonder/protocol";
import { SidePanelProvider } from "@yonder/ui-shell";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MeetingPhotoGallery } from "../features/meetings/meeting-photo-gallery.tsx";
import { MessageEntry } from "../pages/conversation-message-entry.tsx";
import { MeetingArchiveImage } from "../pages/item-meeting-photos.tsx";
import { getAttachmentDownloadItem, MessageAttachments } from "../pages/message-attachments.tsx";
import { AttachmentReader } from "./attachment-preview.tsx";
import { PhotoRotations, photoRotations } from "./photo-rotation.tsx";
import { PhotoViewer } from "./photo-viewer.tsx";

const { cached, fetchContent, session, listeners } = vi.hoisted(() => ({
	cached: new Map<string, Blob>(),
	session: { id: "me" },
	listeners: new Set<() => void>(),
	fetchContent: vi.fn(),
}));

vi.mock("@yonder/ui-data", () => ({
	useApi: () => api,
	usePerson: () => session,
	chatCacheGeneration: () => 0,
	onMediaInvalidated: (_owner: string, _resource: unknown, _variant: string, callback: () => void) => {
		listeners.add(callback);
		return () => {
			listeners.delete(callback);
		};
	},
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

const api = {
	meetingPhotoDownload: vi.fn().mockResolvedValue({ url: null }),
	meetingPhoto: fetchContent,
	attachmentContent: fetchContent,
	attachmentDownload: vi.fn().mockResolvedValue({ url: null }),
};
const file: Attachment = { id: "report", name: "report.txt", kind: "file", mimeType: "text/plain", size: 4096 };
const first: Attachment = { ...file, id: "first", name: "first.png", mimeType: "image/png" };
const second: Attachment = { ...first, id: "second", name: "second.png" };
const download = vi.fn<(name: string, url: string) => void>();

beforeEach(() => {
	cached.clear();
	session.id = "me";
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
	expect(screen.getByLabelText("app.retry")).toBeInTheDocument();
	await act(row.run);
	expect(fetchContent).toHaveBeenCalledTimes(2);
	expect(download).toHaveBeenCalledExactlyOnceWith(attachment.name, "blob:original-5");
	expect(screen.queryByLabelText("app.retry")).toBeNull();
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

function visibleTiles() {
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
}

test("a folded group withholds other thumbnails and still opens all originals in order", async () => {
	visibleTiles();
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

const side = { open: vi.fn(), push: vi.fn(), close: vi.fn(), back: vi.fn() };

test("a stalled photo exit releases the modal once even if the animation finishes late", async () => {
	vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
	const close = vi.fn();
	render(<PhotoViewer src="blob:photo" alt={first.name} onClose={close} />);
	const image = screen.getByAltText(first.name);
	vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 180));
	let resume!: () => void;
	const finished = new Promise<void>((resolve) => {
		resume = resolve;
	});
	Object.defineProperty(image, "animate", { value: () => ({ finished, cancel: vi.fn() }) });
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		fireEvent.click(screen.getByTitle("Close preview"));
		expect(close).not.toHaveBeenCalled();
		act(() => {
			vi.advanceTimersByTime(500);
		});
		expect(close).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
	resume();
	await finished;
	expect(close).toHaveBeenCalledOnce();
});

test("with a side panel, a pending image opens immediately without an anchor and a document still opens alongside", async () => {
	side.open.mockClear();
	let finish!: (value: Blob) => void;
	fetchContent.mockReturnValue(
		new Promise<Blob>((resolve) => {
			finish = resolve;
		}),
	);
	render(
		<SidePanelProvider value={side}>
			<MessageAttachments attachments={[first, file]} pending />
		</SidePanelProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Open first.png" }));
	const dialog = screen.getByRole("dialog");
	expect(dialog.closest(".photo-viewer")).not.toBeNull();
	expect(side.open).not.toHaveBeenCalled();
	fireEvent.click(within(dialog).getByTitle("Close preview"));
	await act(async () => finish(new Blob(["late"])));
	expect(screen.queryByRole("dialog")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Open report.txt" }));
	expect(side.open).toHaveBeenCalledWith(expect.objectContaining({ key: "attachment:report" }));
});

test.each(["revoke", "account"])("a delayed original cannot reopen a photo after %s", async (reason) => {
	let finish!: (value: Blob) => void;
	fetchContent.mockReturnValue(
		new Promise<Blob>((resolve) => {
			finish = resolve;
		}),
	);
	const entry = () => (
		<MessageEntry
			personId={session.id}
			self={false}
			onResend={vi.fn()}
			disconnected={false}
			message={{
				id: "image-message",
				conversationId: "chat",
				senderId: "sender",
				senderKind: "person",
				type: "text",
				body: "",
				streaming: false,
				attachments: [first],
				replyToId: null,
				createdAt: "2026-11-15T00:00:00Z",
				editedAt: null,
				version: 1,
			}}
		/>
	);
	const { rerender } = render(entry());
	fireEvent.click(screen.getByRole("button", { name: "Open first.png" }));
	await waitFor(() => expect(fetchContent).toHaveBeenCalled());
	expect(screen.getByRole("dialog")).toBeInTheDocument();
	if (reason === "account") {
		session.id = "other";
		rerender(entry());
	} else
		act(() => {
			for (const cb of [...listeners]) cb();
		});
	expect(screen.queryByRole("dialog")).toBeNull();
	await act(async () => finish(new Blob(["late"])));
	expect(screen.queryByRole("dialog")).toBeNull();
});

test("only one audio card expands across rows, video opens paused and closes on blank space", async () => {
	const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
	vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
	const audio = { ...file, id: "a", name: "a.mp3", mimeType: "audio/mpeg" };
	const other = { ...audio, id: "b", name: "b.mp3" };
	const video = { ...file, id: "v", name: "v.mp4", mimeType: "video/mp4" };
	fetchContent.mockResolvedValue(new Blob(["media"]));
	side.open.mockClear();
	render(
		<SidePanelProvider value={side}>
			<MessageAttachments attachments={[audio]} />
			<MessageAttachments attachments={[other, video]} />
		</SidePanelProvider>,
	);
	for (const item of [audio, other]) {
		fireEvent.click(screen.getByRole("button", { name: `Open ${item.name}` }));
		await waitFor(() => expect(document.querySelectorAll(".attachment-media-reader audio[src]")).toHaveLength(1));
		expect(document.querySelector("audio")?.closest("[data-attachment-id]")).toHaveAttribute(
			"data-attachment-id",
			item.id,
		);
		expect(screen.queryByRole("dialog")).toBeNull();
	}
	expect(pause).toHaveBeenCalledTimes(1);
	fireEvent.click(screen.getByRole("button", { name: "Open v.mp4" }));
	expect(document.querySelector("audio")).toBeNull();
	const dialog = screen.getByRole("dialog");
	await waitFor(() => expect(dialog.querySelector("video[src]")).not.toBeNull());
	const player = dialog.querySelector("video");
	if (!player?.parentElement) throw new Error("Missing video player");
	expect(player.controls).toBe(true);
	expect(player.autoplay).toBe(false);
	fireEvent.click(player);
	expect(dialog).toBeInTheDocument();
	fireEvent.click(player.parentElement);
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(pause).toHaveBeenCalledTimes(3);
	expect(side.open).not.toHaveBeenCalled();
});

test("unknown files offer the original on the card without a blank reader", async () => {
	const archive = { ...file, id: "z", name: "z.bin", mimeType: "application/octet-stream" };
	fetchContent.mockResolvedValue(new Blob(["data"]));
	render(<MessageAttachments attachments={[archive]} />);
	fireEvent.click(screen.getByRole("button", { name: "Open z.bin" }));
	fireEvent.click(await screen.findByTitle("Download original"));
	expect(download).toHaveBeenCalledWith(archive.name, "blob:original-4");
	expect(screen.queryByRole("dialog")).toBeNull();
});

test("a slow original upgrades a visible thumbnail and only the original can be downloaded", async () => {
	visibleTiles();
	cached.set("thumb:first", new Blob(["mini"]));
	let finish!: (value: Blob) => void;
	fetchContent.mockReturnValue(
		new Promise<Blob>((resolve) => {
			finish = resolve;
		}),
	);
	render(<MessageAttachments attachments={[first]} />);
	const tile = screen.getByRole("button", { name: "Open first.png" });
	await within(tile).findByRole("img", { name: first.name });
	fireEvent.click(tile);
	const dialog = screen.getByRole("dialog");
	expect(await within(dialog).findByRole("img", { name: first.name })).toHaveAttribute("src", "blob:original-4");
	expect(within(dialog).queryByTitle("Download original")).toBeNull();
	await act(async () => finish(new Blob(["original"])));
	await waitFor(() =>
		expect(within(dialog).getByRole("img", { name: first.name })).toHaveAttribute("src", "blob:original-8"),
	);
	fireEvent.click(within(dialog).getByTitle("Download original"));
	expect(download).toHaveBeenCalledExactlyOnceWith(first.name, "blob:original-8");
});

test("empty originals have an explicit state even for media", () => {
	render(<AttachmentReader file={{ name: "empty.mp4", mimeType: "video/mp4", blob: new Blob() }} />);
	expect(screen.getByRole("status")).toHaveTextContent("This file is empty.");
});
test.each(["error", "loadeddata"])("video %s without a decodable frame replaces the black player", async (event) => {
	const { container } = render(
		<AttachmentReader file={{ name: "clip.mp4", mimeType: "video/mp4", blob: new Blob(["media"]) }} />,
	);
	await waitFor(() => expect(container.querySelector("video[src]")).not.toBeNull());
	const player = container.querySelector("video");
	if (!player) throw new Error("Missing player");
	fireEvent(player, new Event(event));
	expect(container.querySelector("video")).toBeNull();
	expect(screen.getByRole("status")).toHaveTextContent("cannot play");
});

test("AVI does not leave a player behind on a platform with no AVI support", async () => {
	vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("");
	const { container } = render(
		<AttachmentReader file={{ name: "clip.avi", mimeType: "video/x-msvideo", blob: new Blob(["media"]) }} />,
	);
	expect(await screen.findByRole("status")).toHaveTextContent("cannot play");
	expect(container.querySelector("video")).toBeNull();
});

test("a live photo opens with its corrected angle from the archived transcript in a modal", async () => {
	const { createMemoryStorage } = await vi.importActual<typeof import("@yonder/ui-data")>("@yonder/ui-data");
	const storage = createMemoryStorage();
	const image = new Blob(["camera"], { type: "image/jpeg" });
	const live = { id: "shot", ownerId: session.id, recordingId: "local", elapsedMs: 2000, image };
	const capture = render(
		<PhotoRotations.Provider value={photoRotations(storage, session.id)}>
			<MeetingPhotoGallery photos={[live]} initialPhotoId={live.id} onClose={() => {}} />
		</PhotoRotations.Provider>,
	);
	fireEvent.click(await screen.findByRole("button", { name: "View tools" }));
	fireEvent.click(screen.getByRole("button", { name: "Rotate clockwise" }));
	capture.unmount();
	fetchContent.mockResolvedValue(image);
	const archive = render(
		<PhotoRotations.Provider value={photoRotations(storage, session.id)}>
			<dialog open>
				<MeetingArchiveImage
					meetingId="server"
					zoomable
					photo={{ clientPhotoId: live.id, elapsedMs: live.elapsedMs, byteLength: image.size }}
				/>
			</dialog>
		</PhotoRotations.Provider>,
	);
	const thumbnail = await screen.findByRole("img");
	fireEvent.click(thumbnail);
	await waitFor(() =>
		expect(
			archive.container.querySelector<HTMLImageElement>("dialog .attachment-image-area img")?.style.transform,
		).toBe("rotate(90deg)"),
	);
	expect(api.meetingPhotoDownload).toHaveBeenCalledWith("server", "shot", "original");
	fireEvent.click(screen.getByTitle("Close preview"));
	await waitFor(() => expect(archive.container.querySelector(".photo-viewer")).toBeNull());
	expect(thumbnail).toBeInTheDocument();
});

test("a stale attachment reports cloud expiry on the server response, even before message refetch", async () => {
	fetchContent.mockRejectedValueOnce(
		new ApiError({ status: 410, code: "not_found", message: "missing", details: { reason: "storage_expired" } }),
	);
	render(<MessageAttachments attachments={[file]} />);
	await act(item(file.name).run);
	expect(screen.getByText("me.quota.membership.cloudExpired")).toBeVisible();
	expect(download).not.toHaveBeenCalled();
});
test("expired cloud files can still be downloaded from a local original", async () => {
	cached.set(file.id, new Blob(["local"]));
	render(<MessageAttachments attachments={[{ ...file, expiredAt: "2027-01-05T12:00:00Z" }]} />);
	await act(item(file.name).run);
	expect(download).toHaveBeenCalled();
	expect(fetchContent).not.toHaveBeenCalled();
});
