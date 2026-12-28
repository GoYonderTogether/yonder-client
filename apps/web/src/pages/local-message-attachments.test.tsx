// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { LocalMessageAttachments } from "./local-message-attachments.tsx";

const state = vi.hoisted(() => ({ open: vi.fn(), preview: vi.fn(), available: true }));
vi.mock("./device-file-link.tsx", () => ({
	DeviceFileLink: ({
		renderTrigger,
	}: {
		renderTrigger: (source: unknown, open: () => void, disabled: boolean) => React.ReactNode;
	}) => renderTrigger(state.available ? { scope: "device" } : undefined, state.open, false),
}));
vi.mock("../lib/device-file-preview-session.ts", () => ({ useDeviceFilePreview: state.preview }));
vi.mock("../lib/image-display.ts", () => ({ ensureDisplayBlob: async (file: Blob) => file }));
vi.mock("../lib/use-object-url.ts", () => ({ useObjectUrl: (blob?: Blob) => (blob ? "blob:local" : "") }));
vi.mock("../lib/use-video-poster.ts", () => ({ useVideoPoster: (blob?: Blob) => blob }));
vi.mock("../preview/preview-i18n.ts", () => ({
	usePreviewTranslation: () => (_key: string, values: { name: string }) => values.name,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../preview/attachment-preview.tsx", () => ({
	AttachmentPreview: ({
		file,
		imageNavigation,
	}: {
		file: { name: string };
		imageNavigation?: { move: (direction: number) => void };
	}) => (
		<button type="button" onClick={() => imageNavigation?.move(1)}>
			Viewing {file.name}
		</button>
	),
}));

const files = ["a.png", "b.png", "c.png", "clip.mp4", "report.pdf"].map((name) => ({
	name,
	path: `~/Yonder/${"a".repeat(32)}/${name}`,
	connectionId: "con_mac",
}));
beforeEach(() => {
	vi.clearAllMocks();
	state.available = true;
	state.preview.mockReturnValue({ document: { head: { kind: "file", blob: new Blob(["media"]) } }, progress: {} });
});
test("local media participates in the folded gallery and documents only open on demand", async () => {
	const { container } = render(<LocalMessageAttachments files={files} pending={false} />);
	await waitFor(() => expect(container.querySelectorAll("img.message-attachment-image")).toHaveLength(2));
	expect(container.querySelector(".attachment-video-play")).toBeInTheDocument();
	expect(container.querySelectorAll(".message-image-stack-item[hidden]")).toHaveLength(2);
	expect(new Set(state.preview.mock.calls.map((args) => args[1]))).toEqual(new Set([files[0]?.path, files[3]?.path]));
	fireEvent.click(screen.getByRole("button", { name: "report.pdf" }));
	expect(state.open).toHaveBeenCalledOnce();
	fireEvent.click(screen.getByRole("button", { name: "a.png" }));
	fireEvent.click(screen.getByText("Viewing a.png"));
	expect(screen.getByText("Viewing b.png")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "clip.mp4" }));
	expect(screen.getByText("Viewing clip.mp4")).toBeInTheDocument();
});
test("without an authorized source every attachment retains its file card and no bytes are requested", () => {
	state.available = false;
	const { container } = render(<LocalMessageAttachments files={files} pending={false} />);
	expect(container.querySelectorAll(".message-attachment-file")).toHaveLength(files.length);
	expect(state.preview).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "clip.mp4" }));
	expect(state.open).toHaveBeenCalledOnce();
});

test("scrolling offscreen keeps the loaded media tile mounted", async () => {
	let intersect: (visible: boolean) => void = () => {};
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(callback: IntersectionObserverCallback) {
				intersect = (visible) =>
					callback(
						[{ isIntersecting: visible }] as IntersectionObserverEntry[],
						this as unknown as IntersectionObserver,
					);
			}
			observe() {}
			disconnect() {}
		},
	);
	try {
		const { container } = render(<LocalMessageAttachments files={files.slice(0, 1)} pending={false} />);
		expect(state.preview).not.toHaveBeenCalled();
		act(() => intersect(true));
		const image = await screen.findByAltText("a.png");
		act(() => intersect(false));
		expect(container.querySelector("img.message-attachment-image")).toBe(image);
	} finally {
		vi.unstubAllGlobals();
	}
});
