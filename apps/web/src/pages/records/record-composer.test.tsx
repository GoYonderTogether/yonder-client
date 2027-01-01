// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { type ComponentProps, useEffect } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { RecordComposer } from "./record-composer.tsx";
import type { RecordMap } from "./record-map.tsx";

const calls = vi.hoisted(() => ({
	create: vi.fn(),
	change: vi.fn(),
	upload: vi.fn(),
	saved: vi.fn(),
	closed: vi.fn(),
}));
vi.mock("./record-map.tsx", () => ({
	RecordMap: ({ camera, onChange, onReady }: ComponentProps<typeof RecordMap>) => {
		useEffect(() => {
			onReady?.({
				west: 119,
				east: 121,
				south: 30,
				north: 32,
				layers: {},
				labels: [{ name: "附近公园", lat: 31.004, lng: 120, rank: 1 }],
			});
		}, [onReady]);
		return (
			<button type="button" onClick={() => onChange({ ...camera, center: { lat: 31, lng: 120 } }, true)}>
				Pick point
			</button>
		);
	},
}));
vi.mock("@yonder/ui-data", () => ({ useApi: () => ({ uploadAttachment: calls.upload }), usePerson: () => undefined }));
vi.mock("./records-api.ts", () => ({
	useRecordTags: () => ({ tags: [] }),
	useRecordActions: () => ({ create: { mutateAsync: calls.create }, change: { mutateAsync: calls.change } }),
}));
const i18n = createI18n("zh-CN");
function mount({
	record,
	files,
	startWithPlace = false,
}: {
	record?: PersonalRecord;
	files?: File[];
	startWithPlace?: boolean;
} = {}) {
	return render(
		<I18nextProvider i18n={i18n}>
			<RecordComposer
				record={record}
				files={files}
				startWithPlace={startWithPlace}
				onClose={calls.closed}
				onSaved={calls.saved}
			/>
		</I18nextProvider>,
	);
}

afterEach(async () => {
	cleanup();
	vi.unstubAllEnvs();
	await waitFor(() => expect(history.state?.attachmentPreview).toBeUndefined());
	history.replaceState(null, "", "/");
	vi.resetAllMocks();
});
const recall = "/memory?view=recall&mode=timeline";
const tagged = { idx: 2, key: "recall", usr: { recallTag: "散步" } };

test("browser Back closes only the empty composer and leaves the selected tag intact", async () => {
	history.replaceState(tagged, "", recall);
	mount();
	history.back();
	await waitFor(() => expect(calls.closed).toHaveBeenCalledOnce());
	expect(history.state).toEqual(tagged);
	expect(location.pathname + location.search).toBe(recall);
	expect(calls.saved).not.toHaveBeenCalled();
});

test("Back keeps guarding a draft after cancelling by button or by another Back", async () => {
	history.replaceState(tagged, "", recall);
	mount();
	const editor = screen.getByPlaceholderText("想记点什么？");
	fireEvent.change(editor, { target: { value: "半句没写完" } });
	history.back();
	fireEvent.click(await screen.findByRole("button", { name: "取消" }));
	expect(editor).toHaveValue("半句没写完");
	history.back();
	await screen.findByRole("button", { name: "放弃" });
	history.back();
	await waitFor(() => expect(screen.queryByRole("button", { name: "放弃" })).toBeNull());
	expect(calls.closed).not.toHaveBeenCalled();
	expect(editor).toHaveValue("半句没写完");
	history.back();
	fireEvent.click(await screen.findByRole("button", { name: "放弃" }));
	expect(calls.closed).toHaveBeenCalledOnce();
	expect(calls.create).not.toHaveBeenCalled();
});

test("saving from All records consumes the composer before opening Records, so Back reaches the tagged page", async () => {
	history.replaceState(tagged, "", recall);
	const view = mount();
	calls.saved.mockImplementationOnce(() => {
		history.pushState({ idx: 3, key: "home" }, "", "/memory");
	});
	fireEvent.change(screen.getByPlaceholderText("想记点什么？"), { target: { value: "散步" } });
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	await waitFor(() => expect(calls.saved).toHaveBeenCalledOnce());
	view.unmount();
	expect(location.search).toBe("");
	history.back();
	await waitFor(() => expect(location.pathname + location.search).toBe(recall));
	expect(history.state).toEqual(tagged);
	expect(calls.closed).not.toHaveBeenCalled();
});

test("Back while saving leaves the editor in place until the write finishes", async () => {
	history.replaceState(tagged, "", recall);
	let finish = () => {};
	calls.create.mockReturnValueOnce(
		new Promise<void>((resolve) => {
			finish = resolve;
		}),
	);
	mount();
	fireEvent.change(screen.getByPlaceholderText("想记点什么？"), { target: { value: "散步" } });
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	const popped = new Promise<void>((resolve) => {
		window.addEventListener("popstate", () => resolve(), { once: true });
	});
	history.back();
	await popped;
	expect(history.state.attachmentPreview).toBeTruthy();
	expect(screen.queryByRole("button", { name: "放弃" })).toBeNull();
	expect(calls.closed).not.toHaveBeenCalled();
	expect(calls.saved).not.toHaveBeenCalled();
	finish();
	await waitFor(() => expect(calls.saved).toHaveBeenCalledOnce());
	expect(history.state).toEqual(tagged);
	expect(calls.create).toHaveBeenCalledOnce();
});

test("save private text with separate tags and place, without creating a chat message", async () => {
	mount();
	expect(screen.getByRole("button", { name: "附件" })).toBeEnabled();
	expect(screen.queryByRole("button", { name: "照片" })).toBeNull();
	expect(document.querySelectorAll("input[type=file]")).toHaveLength(1);
	expect(screen.queryByRole("button", { name: "时间" })).toBeNull();
	expect(screen.getByText("仅自己可见")).toBeTruthy();
	const save = screen.getByRole("button", { name: "保存" });
	expect(save).toBeDisabled();
	expect(save.closest("[data-overlay-footer]")).toBeNull();
	expect(save.closest("[data-overlay-body]")).toBeNull();
	expect(screen.getByRole("switch", { name: "固定到重点顶部" })).not.toBeChecked();
	expect(screen.getByRole("button", { name: "语音" })).toBeEnabled();
	expect(screen.queryByText("从全部记录选")).toBeNull();
	fireEvent.change(screen.getByPlaceholderText("想记点什么？"), { target: { value: " 午后散步 " } });
	fireEvent.click(screen.getByRole("button", { name: "标签" }));
	fireEvent.change(screen.getByPlaceholderText("添加标签，用空格分隔"), { target: { value: "#散步 #周末 散步" } });
	fireEvent.click(screen.getByRole("button", { name: "标签" }));
	expect(screen.getByText("#散步")).toBeVisible();
	expect(screen.getByText("#周末")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "地点" }));
	const marker = history.state.attachmentPreview;
	fireEvent.click(screen.getByText("Pick point"));
	fireEvent.click(screen.getByRole("button", { name: "自定义地点" }));
	fireEvent.change(screen.getByPlaceholderText("给地点起个名字"), { target: { value: "公园" } });
	fireEvent.click(screen.getByRole("button", { name: "完成" }));
	await waitFor(() => expect(history.state?.attachmentPreview).not.toBe(marker));
	fireEvent.click(screen.getByRole("switch", { name: "固定到重点顶部" }));
	fireEvent.click(save);
	await waitFor(() => expect(calls.saved).toHaveBeenCalledTimes(1));
	expect(calls.create.mock.calls[0]?.[0]).not.toHaveProperty("saved");
	expect(calls.create).toHaveBeenCalledWith(
		expect.objectContaining({
			clientNonce: expect.any(String),
			text: "午后散步",
			place: "公园",
			location: { lat: 31, lng: 120 },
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
	const parent = { idx: 3, key: "note", usr: { recordParent: true } };
	const detail = `${recall}&record=note:n`;
	history.replaceState(parent, "", detail);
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
	expect(screen.queryByLabelText("记录时间")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "移除坐标" }));
	fireEvent.change(screen.getByPlaceholderText("想记点什么？"), { target: { value: "After" } });
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	await waitFor(() => expect(calls.saved).toHaveBeenCalledTimes(1));
	expect(history.state).toEqual(parent);
	expect(location.pathname + location.search).toBe(detail);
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
	const toggle = screen.getByRole("switch", { name: "固定到重点顶部" });
	expect(toggle).toBeChecked();
	fireEvent.click(toggle);
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	await waitFor(() => expect(calls.saved).toHaveBeenCalledOnce());
	expect(calls.change).toHaveBeenCalledWith(expect.objectContaining({ id: "note:n", saved: true, pinned: false }));
});

test("Back from the initial picker only closes the map, leaving the draft guard in place", async () => {
	mount({ startWithPlace: true });
	await screen.findByText("Pick point");
	history.back();
	await waitFor(() => expect(screen.queryByText("Pick point")).toBeNull());
	expect(calls.closed).not.toHaveBeenCalled();
	expect(history.state?.attachmentPreview).toBeTruthy();
	fireEvent.change(screen.getByPlaceholderText("想记点什么？"), { target: { value: "A new note" } });
	history.back();
	await screen.findByRole("button", { name: "放弃" });
	expect(calls.closed).not.toHaveBeenCalled();
});

test("links are recognized in the body, without a duplicate URL form or preview", async () => {
	const { container } = mount();
	expect(screen.queryByRole("button", { name: "链接" })).toBeNull();
	expect(container.querySelector('input[type="url"]')).toBeNull();
	const text = "去这里 https://example.com/walk?city=1&day=2，明天一起。\n[地图](https://map.example.org/walk)";
	fireEvent.change(screen.getByPlaceholderText("想记点什么？"), { target: { value: text } });
	expect(screen.queryByRole("link")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	await waitFor(() => expect(calls.saved).toHaveBeenCalledOnce());
	expect(calls.create).toHaveBeenCalledWith(
		expect.objectContaining({ text, url: "https://example.com/walk?city=1&day=2" }),
	);
});

test("secret-bearing and non-web targets do not become attachment links", async () => {
	mount();
	const text = "https://name:pass@host.test/path\nfile:///tmp/path\n[no](javascript:alert)";
	fireEvent.change(screen.getByPlaceholderText("想记点什么？"), { target: { value: text } });
	expect(screen.queryByRole("link")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	await waitFor(() => expect(calls.saved).toHaveBeenCalledOnce());
	expect(calls.create).toHaveBeenCalledWith(expect.objectContaining({ text, url: "" }));
});

test.each([false, true])(
	"legacy standalone links are visible and can be cleared inline (remove=%s)",
	async (remove) => {
		const before = {
			id: "note:x",
			at: "2026-12-20T12:00:00Z",
			kind: "note",
			saved: true,
			pinned: false,
			attachments: [],
			tags: [],
			title: "A walk",
			text: "A walk",
			url: "https://example.com/walk",
		} satisfies PersonalRecord;
		mount({ record: before });
		const input = screen.getByPlaceholderText("想记点什么？");
		expect(input).toHaveValue("A walk\nhttps://example.com/walk");
		if (remove) fireEvent.change(input, { target: { value: "A walk" } });
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		await waitFor(() => expect(calls.saved).toHaveBeenCalledOnce());
		expect(calls.change).toHaveBeenCalledWith(
			expect.objectContaining({ text: before.text, url: remove ? "" : before.url }),
		);
	},
);

test("search and its results stay inside the picker, and the initial offline atlas only suggests places", async () => {
	vi.stubEnv("VITE_YONDER_LOCAL_ATLAS", "1");
	mount();
	fireEvent.click(screen.getByRole("button", { name: "地点" }));
	expect(await screen.findByRole("button", { name: "附近公园" })).toHaveAttribute("aria-pressed", "false");
	expect(screen.getByRole("button", { name: "完成" })).toBeDisabled();
	expect(calls.create).not.toHaveBeenCalled();
	const marker = history.state.attachmentPreview;
	const field = screen.getByLabelText("搜索地点");
	fireEvent.change(field, { target: { value: "附近" } });
	history.back();
	await waitFor(() => expect(field).toHaveValue(""));
	expect(history.state.attachmentPreview).toBe(marker);
	expect(calls.closed).not.toHaveBeenCalled();
	fireEvent.change(field, { target: { value: "公园" } });
	fireEvent.click(screen.getByRole("button", { name: "搜索" }));
	fireEvent.click(screen.getByRole("button", { name: /附近.*公园/ }));
	expect(history.state.attachmentPreview).toBe(marker);
	expect(screen.getByText("Pick point")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "完成" }));
	await waitFor(() => expect(history.state.attachmentPreview).not.toBe(marker));
	expect(calls.closed).not.toHaveBeenCalled();
	expect(screen.getByText("附近公园")).toBeTruthy();
});
