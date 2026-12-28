// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { RecordComposer } from "./record-composer.tsx";

const calls = vi.hoisted(() => ({
	create: vi.fn(),
	change: vi.fn(),
	upload: vi.fn(),
	saved: vi.fn(),
	closed: vi.fn(),
}));
vi.mock("../../features/meetings/meeting-recording-host.tsx", () => ({ useStartRecording: () => undefined }));
vi.mock("@yonder/ui-data", () => ({ useApi: () => ({ uploadAttachment: calls.upload }), usePerson: () => undefined }));
vi.mock("./records-api.ts", () => ({
	useRecordActions: () => ({ create: { mutateAsync: calls.create }, change: { mutateAsync: calls.change } }),
}));
const i18n = createI18n("zh-CN");
function mount({ record, files }: { record?: PersonalRecord; files?: File[] } = {}) {
	return render(
		<I18nextProvider i18n={i18n}>
			<RecordComposer
				record={record}
				files={files}
				startWithPlace={false}
				onClose={calls.closed}
				onSaved={calls.saved}
			/>
		</I18nextProvider>,
	);
}

afterEach(() => {
	cleanup();
	vi.resetAllMocks();
});
test("save private text with separate tags and place, without creating a chat message", async () => {
	mount();
	expect(screen.getByText("仅自己可见")).toBeTruthy();
	const save = screen.getByRole("button", { name: "保存" });
	expect(save).toBeDisabled();
	expect(save.closest("[data-overlay-footer]")).toBeNull();
	expect(save.closest("[data-overlay-body]")).toBeNull();
	expect(screen.getByRole("switch", { name: "固定到记录顶部" })).not.toBeChecked();
	expect(screen.getByRole("button", { name: "音频" })).toBeEnabled();
	expect(screen.queryByText("从回看选")).toBeNull();
	fireEvent.change(screen.getByPlaceholderText("想记点什么？"), { target: { value: " 午后散步 " } });
	fireEvent.click(screen.getByRole("button", { name: "标签" }));
	fireEvent.change(screen.getByPlaceholderText("添加标签，用空格分隔"), { target: { value: "#散步 #周末 散步" } });
	fireEvent.click(screen.getByRole("button", { name: "地点" }));
	fireEvent.change(screen.getByPlaceholderText("输入地点"), { target: { value: "公园" } });
	fireEvent.click(screen.getByRole("switch", { name: "固定到记录顶部" }));
	fireEvent.click(save);
	await waitFor(() => expect(calls.saved).toHaveBeenCalledTimes(1));
	expect(calls.create.mock.calls[0]?.[0]).not.toHaveProperty("saved");
	expect(calls.create).toHaveBeenCalledWith(
		expect.objectContaining({
			clientNonce: expect.any(String),
			text: "午后散步",
			place: "公园",
			tags: ["散步", "周末"],
			pinned: true,
			attachmentIds: [],
		}),
	);
});

test("several uploads can be the entire post, and a failed save retries without reuploading", async () => {
	calls.upload.mockResolvedValueOnce({ id: "a" }).mockResolvedValueOnce({ id: "b" });
	calls.create.mockRejectedValueOnce(new Error("offline"));
	mount({ files: [new File(["a"], "one.pdf"), new File(["b"], "two.pdf")] });
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	await screen.findByRole("alert");
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	await waitFor(() => expect(calls.saved).toHaveBeenCalledTimes(1));
	expect(calls.upload).toHaveBeenCalledTimes(2);
	const draft = calls.create.mock.calls[0]?.[0];
	expect(draft).toMatchObject({ attachmentIds: ["a", "b"], text: "" });
	expect(calls.create.mock.calls[1]?.[0]).toEqual(draft);
});

test("an edit can clear an old location while retaining the original instant", async () => {
	mount({
		record: {
			id: "note:n",
			at: "2026-12-21T01:02:03.154Z",
			kind: "note",
			title: "Before",
			text: "Before",
			location: { lat: 31, lng: 120 },
			tags: [],
			attachments: [],
			pinned: false,
			saved: true,
		},
	});
	fireEvent.click(screen.getByRole("button", { name: "移除坐标" }));
	fireEvent.change(screen.getByPlaceholderText("想记点什么？"), { target: { value: "After" } });
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	await waitFor(() => expect(calls.saved).toHaveBeenCalledTimes(1));
	expect(calls.change.mock.calls[0]?.[0]).toMatchObject({ id: "note:n", location: null, text: "After" });
	expect(calls.change.mock.calls[0]?.[0]).not.toHaveProperty("at");
	expect(calls.create).not.toHaveBeenCalled();
});

test("leaving a draft asks first, cancel keeps it and discard does not send it", async () => {
	mount();
	const editor = screen.getByPlaceholderText("想记点什么？");
	fireEvent.change(editor, { target: { value: "半句没写完" } });
	fireEvent.keyDown(document, { key: "Escape" });
	fireEvent.click(await screen.findByRole("button", { name: "取消" }));
	expect(editor).toHaveValue("半句没写完");
	expect(calls.closed).not.toHaveBeenCalled();
	fireEvent.keyDown(document, { key: "Escape" });
	fireEvent.click(await screen.findByRole("button", { name: "放弃" }));
	expect(calls.closed).toHaveBeenCalledOnce();
	expect(calls.create).not.toHaveBeenCalled();
});

test("editing a legacy pin-only note to unpin it keeps it on the home page", async () => {
	mount({
		record: {
			id: "note:n",
			kind: "note",
			at: "2026-03-01",
			title: "A trace",
			text: "A trace",
			saved: false,
			pinned: true,
			tags: [],
			attachments: [],
		},
	});
	const toggle = screen.getByRole("switch", { name: "固定到记录顶部" });
	expect(toggle).toBeChecked();
	fireEvent.click(toggle);
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	await waitFor(() => expect(calls.saved).toHaveBeenCalledOnce());
	expect(calls.change).toHaveBeenCalledWith(expect.objectContaining({ id: "note:n", saved: true, pinned: false }));
});
