// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { Composer } from "./composer.tsx";
import type { ComposerProps } from "./composer-props.ts";

const { invoke, api } = vi.hoisted(() => ({ invoke: vi.fn(), api: {} }));
vi.mock("@tauri-apps/api/core", () => ({
	invoke,
	Channel: class {
		onmessage: (value: unknown) => void;
		constructor(onmessage: (value: unknown) => void) {
			this.onmessage = onmessage;
		}
	},
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useApi: () => api,
	usePerson: () => undefined,
}));
vi.mock("../lib/image-display.ts", async (original) => ({
	...(await original<typeof import("../lib/image-display.ts")>()),
	ensureDisplayBlob: async (blob: Blob) => blob,
}));
vi.mock("../preview/document-thumbnail.ts", () => ({ createDocumentThumbnail: async () => ({}) }));
vi.mock("./use-voice-input.ts", () => ({ useVoiceInput: () => ({ isListening: false, error: "", cancel: vi.fn() }) }));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	invoke.mockReset();
});

const command = (name: string) => `plugin:yonder-ios-chat-attachments|${name}`;

function pending() {
	let resolve!: (value: unknown) => void;
	const promise = new Promise<unknown>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function renderIphone(major: number, overrides: Partial<ComposerProps> = {}, native = true) {
	if (native) vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(`Mozilla/5.0 (iPhone; CPU iPhone OS ${major}_0)`);
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	// jsdom has no layout. Simulate a wrapped draft with the attachment action on its own row.
	vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
		return this.classList.contains("composer-inline-probe") ? 64 : 0;
	});
	const onFiles = vi.fn();
	const props: ComposerProps = {
		recipientName: null,
		draft: "Unsent text",
		onDraftChange: vi.fn(),
		onSend: vi.fn(),
		onFiles,
		disabled: false,
		disconnected: false,
		sendOnEnter: false,
		mobilePicker: true,
		...overrides,
	};
	const i18n = createI18n("en");
	const composer = (scope: string) => (
		<I18nextProvider i18n={i18n}>
			<AppNoticeProvider>
				<Composer {...props} scope={scope} />
			</AppNoticeProvider>
		</I18nextProvider>
	);
	const view = render(composer("chat-a"));
	const attach = () => fireEvent.click(screen.getByRole("button", { name: "Attach" }));
	return { attach, onFiles, onSend: props.onSend, switchChat: () => view.rerender(composer("chat-b")) };
}

test("iPhone Plus opens an icon grid and Album chooses ordered photos across sources", async () => {
	invoke.mockImplementation(async (name: string, args) => {
		if (name === command("photo_access")) return "full";
		if (name === command("photo_albums")) return [{ id: "trip", title: "Trip" }];
		if (name === command("photo_page")) {
			return args.albumId
				? { assets: [{ id: "trip-photo", createdAt: 1 }], more: false }
				: { assets: [{ id: "recent-photo", createdAt: 2 }], more: false };
		}
		if (name === command("photo_thumbnail")) return [];
		if (name === command("take")) return [1, 2, 3];
		if (name === command("pick")) {
			args.result.onmessage({
				files: [
					{ index: 0, name: "recent.png", mime: "image/png" },
					{ index: 1, name: "trip.png", mime: "image/png" },
				],
			});
		}
	});
	const { attach, onFiles } = renderIphone(16, { onMeeting: vi.fn() });
	attach();
	const tray = within(screen.getByRole("button", { name: "Album" }).closest("fieldset") as HTMLFieldSetElement);
	expect(tray.getAllByRole("button").map((button) => button.textContent)).toEqual([
		"Album",
		"Camera",
		"Files",
		"Recording notes",
	]);
	expect(invoke).not.toHaveBeenCalled();
	fireEvent.click(tray.getByRole("button", { name: "Album" }));
	expect(await screen.findByRole("dialog", { name: "Album" })).toBeVisible();
	fireEvent.click(await screen.findByRole("button", { name: "Select photo 1" }));
	fireEvent.click(await screen.findByRole("button", { name: "Recents" }));
	fireEvent.click(screen.getByRole("menuitemradio", { name: /Trip/ }));
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledWith(command("photo_page"), { albumId: "trip", offset: 0, limit: 48 }),
	);
	const trip = await screen.findByRole("button", { name: "Select photo 1", pressed: false });
	fireEvent.click(trip);
	expect(trip).toHaveAttribute("aria-pressed", "true");
	expect(screen.getByText("2")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "Add (2)" }));
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledWith(command("pick"), {
			session: expect.any(String),
			documents: false,
			camera: false,
			photoIds: ["recent-photo", "trip-photo"],
			allowPhotoFit: false,
			limit: 10,
			result: expect.anything(),
		}),
	);
	await waitFor(() =>
		expect(onFiles).toHaveBeenCalledExactlyOnceWith([
			expect.objectContaining({ name: "recent.png", type: "image/png" }),
			expect.objectContaining({ name: "trip.png", type: "image/png" }),
		]),
	);
});

test("Files opens directly without requesting photo access and discards a stale selection after switching drafts", async () => {
	const documents = pending();
	const documentStarted = pending();
	invoke.mockImplementation(async (name: string, args) => {
		if (name === command("photo_access")) return "undetermined";
		if (name !== command("pick")) return;
		void documents.promise.then(args.result.onmessage);
		await documentStarted.promise;
	});
	const htmlFileClick = vi.spyOn(HTMLInputElement.prototype, "click");
	const { attach, onFiles, switchChat } = renderIphone(17);
	attach();
	expect(screen.getByRole("button", { name: "Album" })).toBeEnabled();
	fireEvent.click(screen.getByRole("button", { name: "Files" }));
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledWith(command("pick"), {
			session: expect.any(String),
			documents: true,
			camera: false,
			photoIds: undefined,
			allowPhotoFit: false,
			limit: 10,
			result: expect.anything(),
		}),
	);
	const docSession = invoke.mock.calls.find(([name]) => name === command("pick"))?.[1].session;
	switchChat();
	expect(invoke).not.toHaveBeenCalledWith(command("release"), { session: docSession });
	documentStarted.resolve(undefined);
	await waitFor(() => expect(invoke).toHaveBeenCalledWith(command("release"), { session: docSession }));
	await act(async () => {
		documents.resolve({ files: [{ index: 0, name: "old-chat.pdf", mime: "application/pdf" }] });
	});
	expect(invoke).not.toHaveBeenCalledWith(command("photo_access"), { request: true });
	expect(onFiles).not.toHaveBeenCalled();
	expect(htmlFileClick).not.toHaveBeenCalled();
});

test.each(["undetermined", "denied", "restricted"])(
	"one-off photos with %s library access go to the draft without opening Photos or sending",
	async (permission) => {
		invoke.mockImplementation(async (name: string, args) => {
			if (name === command("photo_access")) return permission;
			if (name === command("pick"))
				args.result.onmessage({ files: [{ index: 0, name: "picked.jpg", mime: "image/jpeg" }] });
			if (name === command("take")) return [1, 2, 3];
		});
		const send = vi.fn();
		const { attach, onFiles } = renderIphone(17, {
			pickedFiles: { send, retry: vi.fn(), discard: vi.fn(), failed: false },
		});
		attach();
		fireEvent.click(screen.getByRole("button", { name: "Album" }));
		await waitFor(() =>
			expect(onFiles).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ name: "picked.jpg" })]),
		);
		expect(send).not.toHaveBeenCalled();
		expect(invoke).toHaveBeenCalledWith(command("photo_access"), undefined);
		expect(invoke).toHaveBeenCalledWith(
			command("pick"),
			expect.objectContaining({ documents: false, camera: false, photoIds: undefined, limit: 10 }),
		);
		expect(invoke.mock.calls.some(([key]) => key === command("photo_page"))).toBe(false);
	},
);

test.each(["empty", "limited", "failed"])("a %s Album allows one-off picks without changing access", async (state) => {
	invoke.mockImplementation(async (name: string, args) => {
		if (name === command("photo_access")) return state === "failed" ? "full" : "limited";
		if (name === command("photo_albums")) return [];
		if (name === command("photo_page")) {
			if (state === "failed") throw new Error("unavailable");
			return { assets: state === "empty" ? [] : [{ id: "allowed", createdAt: null }], more: false };
		}
		if (name === command("photo_thumbnail")) return [];
		if (name === command("pick"))
			args.result.onmessage({ files: [{ index: 0, name: "once.jpg", mime: "image/jpeg" }] });
		if (name === command("take")) return [1, 2, 3];
	});
	const send = vi.fn();
	const { attach, onFiles } = renderIphone(17, {
		pickedFiles: { send, retry: vi.fn(), discard: vi.fn(), failed: false },
	});
	attach();
	fireEvent.click(screen.getByRole("button", { name: "Album" }));
	if (state === "limited") {
		const tile = await screen.findByRole("button", { name: "Select photo 1" });
		fireEvent.click(tile);
		expect(screen.queryByRole("button", { name: "Choose photos" })).toBeNull();
		expect(screen.getByRole("button", { name: "Send (1)" })).toBeEnabled();
		fireEvent.click(tile);
	}
	fireEvent.click(await screen.findByRole("button", { name: "Choose photos" }));
	await waitFor(() => expect(onFiles).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ name: "once.jpg" })]));
	expect(send).not.toHaveBeenCalled();
	expect(invoke.mock.calls.some(([key]) => key === command("manage_photo_access"))).toBe(false);
});

test("an open Album refreshes after limited Photos access changes", async () => {
	let permitted = false;
	vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
	invoke.mockImplementation(async (name: string, _args) => {
		if (name === command("photo_access")) return "limited";
		if (name === command("photo_albums")) return [];
		if (name === command("photo_page"))
			return { assets: permitted ? [{ id: "permitted", createdAt: null }] : [], more: false };
		if (name === command("photo_thumbnail")) return [];
	});
	const { attach } = renderIphone(17);
	attach();
	expect(invoke).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Album" }));
	expect(await screen.findByRole("button", { name: "Manage access" })).toBeEnabled();
	permitted = true;
	act(() => void window.dispatchEvent(new Event("yonder-ios-photo-library-change")));
	expect(await screen.findByRole("button", { name: "Select photo 1" })).toBeEnabled();
	expect(invoke).not.toHaveBeenCalledWith(command("photo_access"), { request: true });
	expect(invoke).toHaveBeenCalledWith(command("photo_page"), { albumId: null, offset: 0, limit: 48 });
});

test("confirmed Album selections and Files send independently, while Camera failure sends nothing", async () => {
	invoke.mockImplementation(async (name: string, args) => {
		if (name === command("photo_access")) return "full";
		if (name === command("photo_albums")) return [];
		if (name === command("photo_page")) return { assets: [{ id: "photo", createdAt: null }], more: false };
		if (name === command("photo_thumbnail")) return [];
		if (name === command("pick")) {
			if (args.camera) args.result.onmessage({ issue: "cameraUnavailable" });
			else
				args.result.onmessage({
					files: [{ index: 0, name: args.documents ? "file.png" : "photo.png", mime: "image/png" }],
				});
		}
		if (name === command("take")) return [1, 2, 3];
	});
	const directSend = vi.fn();
	const { attach, onSend, onFiles } = renderIphone(17, {
		pickedFiles: { send: directSend, retry: vi.fn(), discard: vi.fn(), failed: false },
	});
	attach();
	fireEvent.click(screen.getByRole("button", { name: "Album" }));
	fireEvent.click(await screen.findByRole("button", { name: "Select photo 1" }));
	fireEvent.click(screen.getByRole("button", { name: "Preview (1)" }));
	await waitFor(() => expect(invoke).toHaveBeenCalledWith(command("photo_thumbnail"), { id: "photo", preview: true }));
	fireEvent.click(screen.getByRole("button", { name: "Back to photos" }));
	expect(screen.queryByRole("checkbox")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Send (1)" }));
	await waitFor(() =>
		expect(directSend).toHaveBeenNthCalledWith(1, [expect.objectContaining({ name: "photo.png" })], false),
	);

	expect(invoke).toHaveBeenCalledWith(
		command("pick"),
		expect.objectContaining({
			photoIds: ["photo"],
			allowPhotoFit: true,
		}),
	);

	attach();
	fireEvent.click(await screen.findByRole("button", { name: "Camera" }));
	expect(await screen.findByText("Camera unavailable on this device.")).toBeVisible();
	expect(directSend).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole("alert")).toBeNull();

	fireEvent.click(screen.getByRole("button", { name: "Send file" }));
	expect(screen.queryByText("Camera unavailable on this device.")).toBeNull();
	await waitFor(() =>
		expect(directSend).toHaveBeenNthCalledWith(2, [expect.objectContaining({ name: "file.png" })], true),
	);
	expect(invoke).toHaveBeenCalledWith(command("pick"), expect.objectContaining({ camera: true, allowPhotoFit: false }));
	expect(invoke).toHaveBeenCalledWith(
		command("pick"),
		expect.objectContaining({ documents: true, allowPhotoFit: false }),
	);

	attach();
	fireEvent.click(screen.getByRole("button", { name: "Album" }));
	fireEvent.click(await screen.findByRole("button", { name: "Select photo 1" }));
	expect(screen.queryByRole("checkbox")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Send (1)" }));
	await waitFor(() =>
		expect(directSend).toHaveBeenNthCalledWith(3, [expect.objectContaining({ name: "photo.png" })], false),
	);
	expect(invoke).toHaveBeenCalledWith(
		command("pick"),
		expect.objectContaining({ photoIds: ["photo"], allowPhotoFit: true }),
	);

	expect(onFiles).not.toHaveBeenCalled();
	expect(onSend).not.toHaveBeenCalled();
	expect(screen.getByRole("textbox")).toHaveValue("Unsent text");
});

test("mobile Web uses its actual image input without accepting a result from an old conversation", () => {
	const directSend = vi.fn();
	const { attach, onFiles, switchChat } = renderIphone(
		17,
		{ pickedFiles: { send: directSend, retry: vi.fn(), discard: vi.fn(), failed: false } },
		false,
	);
	const photo = new File(["photo"], "one.png", { type: "image/png" });
	attach();
	fireEvent.click(screen.getByRole("button", { name: "Album" }));
	fireEvent.change(screen.getByLabelText("Upload images"), { target: { files: [photo] } });
	expect(directSend).toHaveBeenCalledExactlyOnceWith([photo], false);
	attach();
	fireEvent.click(screen.getByRole("button", { name: "Send file" }));
	switchChat();
	fireEvent.change(screen.getByLabelText("Upload files"), { target: { files: [photo] } });
	expect(directSend).toHaveBeenCalledTimes(1);
	expect(onFiles).not.toHaveBeenCalled();
	expect(screen.getByRole("textbox")).toHaveValue("Unsent text");
});

test("iPhone draft photos can be previewed without storage options", async () => {
	vi.stubGlobal(
		"URL",
		class extends URL {
			static createObjectURL() {
				return "blob:draft-photo";
			}
			static revokeObjectURL() {}
		},
	);
	const jpeg = new Blob(["photo"], { type: "image/jpeg" });
	renderIphone(17, {
		files: [
			{
				id: "photo",
				blob: jpeg,
				mimeType: jpeg.type,
				name: "IMG_0001.jpg",
				imagePrepared: true,
				status: "ready",
				optimized: {
					blob: jpeg,
					name: "IMG_0001.jpg",
					mimeType: jpeg.type,
					width: 50,
					height: 100,
					nonce: "photo-thumb",
				},
			},
			{
				id: "doc",
				blob: new Blob(["notes"], { type: "text/plain" }),
				mimeType: "text/plain",
				name: "notes.txt",
				status: "ready",
			},
		],
	});

	const preview = screen.getByRole("button", { name: "Preview IMG_0001.jpg" });
	expect(await within(preview).findByRole("img")).toHaveAttribute("src", "blob:draft-photo");
	expect(preview).not.toHaveAttribute("data-iphone-photo");
	expect(screen.queryByText("IMG_0001.jpg")).not.toBeInTheDocument();
	expect(screen.queryByText(/\bKB\b/)).not.toBeInTheDocument();
	expect(screen.queryByText("Optimized")).not.toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Remove IMG_0001.jpg" })).toBeEnabled();
	expect(screen.getByRole("button", { name: "Preview notes.txt" })).toBeEnabled();

	expect(screen.queryByRole("checkbox", { name: "Send original" })).not.toBeInTheDocument();
	fireEvent.click(preview);
	expect(screen.queryByRole("checkbox")).toBeNull();
});

test.each(["preparing", "uploading"] as const)(
	"a %s file shows one spinner and only preview and remove actions",
	(status) => {
		const onRemoveFile = vi.fn();
		renderIphone(17, {
			onRemoveFile,
			files: [{ id: "zip", blob: new Blob(["file"]), mimeType: "application/zip", name: "one.zip", status }],
		});
		const preview = screen.getByRole("button", { name: "Preview one.zip" });
		const tile = preview.closest(".composer-file") as HTMLElement;
		expect(within(tile).getAllByRole("button")).toHaveLength(2);
		expect(within(tile).getByRole("status").querySelector(".animate-spin")).toBeTruthy();
		fireEvent.click(within(tile).getByRole("button", { name: "Remove one.zip" }));
		expect(onRemoveFile).toHaveBeenCalledWith("zip");
	},
);

test("failed direct photos keep local previews and a single retry, separately from the editing draft", async () => {
	vi.stubGlobal(
		"URL",
		class extends URL {
			static createObjectURL() {
				return "blob:failed-original";
			}
			static revokeObjectURL() {}
		},
	);
	const pickedFiles = {
		send: vi.fn(),
		retry: vi.fn(),
		discard: vi.fn(),
		failed: true,
		files: ["a", "b"].map((id) => ({
			id,
			name: `${id}.jpg`,
			blob: new Blob([id], { type: "image/jpeg" }),
			mimeType: "image/jpeg",
			status: "preparing" as const,
		})),
	};
	const onDraftChange = vi.fn();
	const { onSend } = renderIphone(17, { pickedFiles, onDraftChange, onSendVoice: vi.fn(), sendOnEnter: true });
	const editor = screen.getByDisplayValue("Unsent text");
	fireEvent.change(editor, { target: { value: "edited" } });
	expect(onDraftChange).toHaveBeenCalled();
	fireEvent.keyDown(editor, { key: "Enter" });
	expect(onSend).not.toHaveBeenCalled();
	expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
	expect(screen.getByRole("button", { name: "Voice input" })).toBeDisabled();
	const preview = screen.getByRole("button", { name: "Preview b.jpg" });
	expect(await within(preview).findByRole("img")).toHaveAttribute("src", "blob:failed-original");
	expect(screen.queryByText("Could not upload attachments.")).toBeNull();
	expect(screen.queryByRole("button", { name: "Remove b.jpg" })).toBeNull();
	fireEvent.click(preview);
	const header = screen.getByRole("heading", { name: "b.jpg" }).closest("header");
	if (!header) throw new Error("Missing photo viewer header");
	fireEvent.click(within(header).getByRole("button", { name: "Close preview" }));
	fireEvent.click(screen.getByRole("button", { name: "Try again" }));
	expect(pickedFiles.retry).toHaveBeenCalledOnce();
	expect(onSend).not.toHaveBeenCalled();
	expect(screen.getByDisplayValue("edited")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "Discard send" }));
	expect(pickedFiles.discard).not.toHaveBeenCalled();
	const dialog = await screen.findByRole("dialog");
	expect(dialog).toHaveTextContent("a.jpg, b.jpg");
	fireEvent.click(within(dialog).getByRole("button", { name: "Discard send" }));
	expect(pickedFiles.discard).toHaveBeenCalledOnce();
});

test("WeChat picker toggles Original, expands fullscreen, and shows video duration badges", async () => {
	invoke.mockImplementation(async (name: string, args) => {
		if (name === command("photo_access")) return "full";
		if (name === command("photo_albums")) return [{ id: "recents", title: "Recents", count: 2, coverId: "p1" }];
		if (name === command("photo_page"))
			return {
				assets: [
					{ id: "p1", createdAt: 2, mediaType: "image", duration: null },
					{ id: "v1", createdAt: 1, mediaType: "video", duration: 65 },
				],
				more: false,
			};
		if (name === command("photo_thumbnail")) return [];
		if (name === command("pick")) args.result.onmessage({ files: [{ index: 0, name: "p1.jpg", mime: "image/jpeg" }] });
		if (name === command("take")) return [1, 2, 3];
	});
	const directSend = vi.fn();
	const { attach } = renderIphone(17, {
		pickedFiles: { send: directSend, retry: vi.fn(), discard: vi.fn(), failed: false },
	});
	attach();
	fireEvent.click(screen.getByRole("button", { name: "Album" }));
	expect(await screen.findByText("1:05")).toBeVisible();
	const expand = document.querySelector<HTMLButtonElement>("[data-expand-toggle]");
	if (!expand) throw new Error("Missing expand toggle");
	expect(expand).toHaveAttribute("aria-pressed", "false");
	fireEvent.click(expand);
	expect(expand).toHaveAttribute("aria-pressed", "true");
	fireEvent.click(screen.getByRole("button", { name: "Select photo 1" }));
	const orig = screen.getByRole("button", { name: "Original" });
	fireEvent.click(orig);
	expect(orig).toHaveAttribute("aria-pressed", "true");
	fireEvent.click(screen.getByRole("button", { name: "Send (1)" }));
	await waitFor(() => expect(directSend).toHaveBeenCalledWith([expect.objectContaining({ name: "p1.jpg" })], true));
	expect(invoke).toHaveBeenCalledWith(
		command("pick"),
		expect.objectContaining({ photoIds: ["p1"], allowPhotoFit: false }),
	);
});
