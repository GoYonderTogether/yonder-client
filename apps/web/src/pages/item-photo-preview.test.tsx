// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ConnectorWatchItem, ItemDetail } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ItemPhotoPreview } from "./item-photo-preview.tsx";

const mock = vi.hoisted(() => ({
	client: { request: vi.fn() },
	read: vi.fn(),
	access: vi.fn(),
	host: true,
	local: { deviceId: "phone", sessionId: "login", ownerId: "me" },
	grant: { id: "grant", deviceId: "phone", connectorId: "apple-photos", revision: 2, status: "online" },
	changed: undefined as undefined | ((id?: string) => void),
	create: vi.fn(),
	revoke: vi.fn(),
}));
vi.mock("@yonder/ui-data", () => ({
	useData: () => ({ client: mock.client }),
	useConnectors: () => ({ isSuccess: true, data: { items: [mock.grant] } }),
}));
vi.mock("../lib/ios-chat-attachments.ts", () => ({
	getIphonePhotoAccess: mock.access,
	isIphoneAttachmentHost: () => mock.host,
	readIphonePhotoThumbnail: mock.read,
}));
vi.mock("../lib/local-files.ts", () => ({
	useLocalFilesContext: () => mock.local,
	onLocalFilesChanged: (listener: typeof mock.changed) => {
		mock.changed = listener;
		return () => {
			mock.changed = undefined;
		};
	},
}));

const sample = {
	deviceId: "phone",
	connectionId: "grant",
	grantRevision: 2,
	photos: [{ id: "asset", createdAt: null }],
};
const language = createI18n("zh-CN");
function view(id = "task", sessionId = id, preview: boolean | null = true) {
	const watch = { deviceId: "phone", connectorId: "apple-photos", online: true, sessionId } as ConnectorWatchItem;
	const item = {
		id,
		source: "conversation",
		...(preview === null ? {} : { photoPreviewAvailable: preview }),
		conversationId: id,
		connectorIntake: { deviceId: "phone", connectorId: "apple-photos" },
	} as ItemDetail;
	return (
		<I18nextProvider i18n={language}>
			<ItemPhotoPreview item={item} watch={watch} />
		</I18nextProvider>
	);
}
async function toggle() {
	fireEvent.click(await screen.findByRole("button"));
}
beforeEach(() => {
	mock.host = true;
	mock.local.deviceId = "phone";
	mock.grant.revision = 2;
	mock.client.request.mockResolvedValue(sample);
	mock.read.mockResolvedValue(new Blob(["image"]));
	mock.access.mockResolvedValue("limited");
	mock.create.mockReturnValue("blob:sample");
	vi.stubGlobal(
		"URL",
		Object.assign(class extends URL {}, { createObjectURL: mock.create, revokeObjectURL: mock.revoke }),
	);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

test("requires the original iPhone, import and watch", () => {
	mock.host = false;
	const page = render(view());
	expect(screen.queryByRole("button")).toBeNull();
	mock.host = true;
	mock.local.deviceId = "other";
	page.rerender(view());
	expect(screen.queryByRole("button")).toBeNull();
	mock.local.deviceId = "phone";
	page.rerender(view("task", "different"));
	expect(screen.queryByRole("button")).toBeNull();
	expect(mock.client.request).not.toHaveBeenCalled();
});

test.each([{ connectionId: "other" }, { grantRevision: 3 }, { deviceId: "other" }])(
	"rejects a mismatched sample %o before PhotoKit",
	async (mismatch) => {
		mock.client.request.mockResolvedValue({ ...sample, ...mismatch });
		render(view());
		await toggle();
		await screen.findByText(/暂时无法预览/);
		expect(mock.read).not.toHaveBeenCalled();
	},
);

test("no historical index is not an empty library", async () => {
	mock.client.request.mockRejectedValue({ status: 404 });
	render(view());
	await toggle();
	await screen.findByText(/暂时无法预览/);
	expect(mock.read).not.toHaveBeenCalled();
});

test.each([null, false])("requires an explicit server preview flag (%s)", async (preview) => {
	await act(async () => {
		render(view("task", "task", preview));
	});
	expect(screen.queryByRole("button")).toBeNull();
	expect(mock.access).not.toHaveBeenCalled();
});

test.each(["denied", "restricted", "undetermined", "unknown", "error"])(
	"hides a stale online grant for system status %s",
	async (status) => {
		if (status === "error") mock.access.mockRejectedValue(new Error("bridge unavailable"));
		else mock.access.mockResolvedValue(status);
		await act(async () => {
			render(view());
		});
		expect(mock.access).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("button")).toBeNull();
		expect(mock.client.request).not.toHaveBeenCalled();
	},
);

test("foreground and library updates invalidate stale checks even before opening", async () => {
	let resolve!: (value: string) => void;
	mock.access.mockReturnValueOnce(
		new Promise<string>((done) => {
			resolve = done;
		}),
	);
	render(view());
	expect(screen.queryByRole("button")).toBeNull();
	mock.access.mockResolvedValue("denied");
	await act(async () => {
		window.dispatchEvent(new Event("yonder-foreground"));
	});
	await act(async () => resolve("full"));
	expect(screen.queryByRole("button")).toBeNull();
	mock.access.mockResolvedValue("full");
	fireEvent(window, new Event("yonder-ios-photo-library-change"));
	await screen.findByRole("button");
	mock.access.mockResolvedValue("restricted");
	await act(async () => {
		window.dispatchEvent(new Event("yonder-ios-photo-library-change"));
	});
	expect(screen.queryByRole("button")).toBeNull();
	expect(mock.client.request).not.toHaveBeenCalled();
});

test("checks permission on tap and again after fetching the index", async () => {
	render(view());
	await screen.findByRole("button");
	mock.access.mockResolvedValueOnce("undetermined");
	await act(async () => {
		fireEvent.click(screen.getByRole("button"));
	});
	expect(screen.queryByRole("button")).toBeNull();
	expect(mock.client.request).not.toHaveBeenCalled();
	fireEvent(window, new Event("yonder-foreground"));
	await screen.findByRole("button");
	mock.access.mockResolvedValueOnce("limited").mockResolvedValueOnce("denied");
	await act(async () => {
		fireEvent.click(screen.getByRole("button"));
	});
	expect(screen.queryByRole("button")).toBeNull();
	expect(mock.client.request).toHaveBeenCalledTimes(1);
	expect(mock.read).not.toHaveBeenCalled();
});

test("only loads on tap and only renders assets still readable under limited access", async () => {
	mock.client.request.mockResolvedValue({ ...sample, photos: [{ id: "removed" }, ...sample.photos] });
	mock.read.mockRejectedValueOnce(new Error("removed"));
	render(view());
	await screen.findByRole("button");
	expect(mock.access).toHaveBeenCalledTimes(1);
	expect(mock.client.request).not.toHaveBeenCalled();
	await toggle();
	await screen.findByRole("img");
	expect(mock.client.request).toHaveBeenCalledWith(
		"/v1/items/task/photo-preview",
		expect.objectContaining({ signal: expect.any(AbortSignal) }),
	);
	expect(mock.read.mock.calls).toEqual([["removed"], ["asset"]]);
	await toggle();
	expect(mock.revoke).toHaveBeenCalledWith("blob:sample");
});

test("revocation, page hide and grant replacement clear visible URLs", async () => {
	const page = render(view());
	await toggle();
	await screen.findByRole("img");
	act(() => mock.changed?.("grant"));
	await act(async () => {
		window.dispatchEvent(new Event("yonder-foreground"));
	});
	expect(screen.queryByRole("button")).toBeNull();
	mock.grant.revision++;
	mock.client.request.mockResolvedValue({ ...sample, grantRevision: mock.grant.revision });
	page.rerender(view());
	expect(screen.queryByRole("img")).toBeNull();
	await toggle();
	await screen.findByRole("img");
	fireEvent(window, new Event("pagehide"));
	fireEvent(window, new Event("pageshow"));
	expect(screen.queryByRole("img")).toBeNull();
	await toggle();
	await screen.findByRole("img");
	mock.grant.revision++;
	page.rerender(view());
	expect(screen.queryByRole("img")).toBeNull();
	expect(mock.revoke).toHaveBeenCalledTimes(3);
});

test("late thumbnails cannot bleed into another import", async () => {
	let resolve!: (value: Blob) => void;
	mock.read.mockReturnValue(
		new Promise<Blob>((done) => {
			resolve = done;
		}),
	);
	const page = render(view());
	await toggle();
	await waitFor(() => expect(mock.read).toHaveBeenCalled());
	page.rerender(view("next"));
	await act(async () => resolve(new Blob(["late"])));
	expect(mock.create).not.toHaveBeenCalled();
	expect(screen.queryByRole("img")).toBeNull();
});

test("a limited selection change clears the preview even if access stays limited", async () => {
	render(view());
	await toggle();
	await screen.findByRole("img");
	fireEvent(window, new Event("yonder-ios-photo-library-change"));
	expect(screen.queryByRole("img")).toBeNull();
	expect(mock.revoke).toHaveBeenCalledWith("blob:sample");
});

test("a slow iCloud download times out independently and cannot overwrite a placeholder", async () => {
	vi.useFakeTimers();
	try {
		let resolve!: (value: Blob) => void;
		mock.client.request.mockResolvedValue({ ...sample, photos: [{ id: "slow" }, ...sample.photos] });
		mock.read.mockReturnValueOnce(
			new Promise<Blob>((done) => {
				resolve = done;
			}),
		);
		render(view());
		await act(async () => {});
		await act(async () => {
			fireEvent.click(screen.getByRole("button"));
		});
		expect(screen.getByRole("img")).toBeTruthy();
		expect(screen.getByText("加载中…")).toBeTruthy();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(15000);
		});
		expect(screen.getByText("无法显示")).toBeTruthy();
		await act(async () => resolve(new Blob(["late"])));
		expect(mock.create).toHaveBeenCalledTimes(1);
		expect(screen.getByRole("img")).toBeTruthy();
	} finally {
		vi.useRealTimers();
	}
});
