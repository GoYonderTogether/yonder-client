// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { ShellProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { RecordsPage } from "./records-page.tsx";

const pin = vi.hoisted(() => vi.fn());
const notice = vi.hoisted(() => vi.fn());
vi.mock("../../features/shared/notice.tsx", () => ({ useAppNotice: () => notice }));
const record: PersonalRecord = {
	id: "note:1",
	kind: "note",
	title: "Private note",
	at: "2026-12-23",
	tags: [],
	attachments: [],
	saved: true,
	pinned: false,
};
let opened = record;
vi.mock("./records-api.ts", () => ({
	useRecord: () => ({ data: opened }),
	useRecords: () => ({ records: [record] }),
	useRecordActions: () => ({ change: { mutate: pin }, remove: {} }),
}));
vi.mock("@yonder/ui-data", () => ({ usePerson: () => undefined }));
vi.mock("../memory/memory-home.tsx", () => ({ MemoryColumn: () => null }));
vi.mock("./record-feed.tsx", () => ({ RecordFeed: () => <p>Saved notes</p> }));
vi.mock("./record-picker.tsx", () => ({ RecordPicker: () => null }));
vi.mock("./record-composer.tsx", () => ({ RecordComposer: () => null }));
vi.mock("./recall-detail.tsx", () => ({
	RecallDetail: ({ search }: { search?: string }) => {
		const location = useLocation();
		return <p title={location.search}>{search || "Note details"}</p>;
	},
}));
vi.mock("./recall-view.tsx", () => ({
	RecallView: ({
		onOpen,
		searchOpen,
	}: {
		searchOpen: boolean;
		onOpen: (record: PersonalRecord, search?: string) => void;
	}) => (
		<>
			{searchOpen && <input aria-label="Search history" />}
			<button
				type="button"
				onClick={() => onOpen({ ...record, kind: "recording", meetingId: "m", id: "recording:m" }, "mountain")}
			>
				Open recording
			</button>
			<button type="button" onClick={() => onOpen(record)}>
				Open result
			</button>
		</>
	),
}));
vi.mock("./record-preview.ts", () => ({ recordTitle: () => record.title }));
const i18n = createI18n("zh-CN");
afterEach(() => {
	cleanup();
	opened = record;
	vi.resetAllMocks();
});

test.each(["mobile", "wide"] as const)(
	"detail back restores the exact Revisit result and position in %s",
	async (mode) => {
		const { container } = render(
			<I18nextProvider i18n={i18n}>
				<MemoryRouter initialEntries={["/memory"]}>
					<ShellProvider value={{ mode, left: null, meOpen: false }}>
						<RecordsPage />
					</ShellProvider>
				</MemoryRouter>
			</I18nextProvider>,
		);
		const scroll = container.querySelector<HTMLElement>("[data-frame-scroll]");
		if (!scroll) throw new Error("missing scrolling element");
		scroll.scrollTop = 135;
		fireEvent.scroll(scroll);
		expect(screen.getByRole("radio", { name: "记录" })).toBeChecked();
		expect(screen.getByRole("button", { name: "记一条" })).toBeEnabled();
		fireEvent.click(screen.getByRole("radio", { name: "回看" }));
		expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
		expect(screen.queryByRole("button", { name: "记一条" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "搜索记录、文件或地点" }));
		const search = await screen.findByLabelText("Search history");
		fireEvent.change(search, { target: { value: "mountain" } });
		scroll.scrollTop = 417;
		fireEvent.scroll(scroll);
		fireEvent.click(screen.getByText("Open result"));
		await screen.findByText("Note details");
		expect(scroll.scrollTop).toBe(0);
		fireEvent.click(screen.getByRole("button", { name: "固定到顶部" }));
		expect(pin).toHaveBeenCalledWith({ id: record.id, pinned: true }, expect.anything());
		fireEvent.click(screen.getByRole("button", { name: "返回" }));
		expect(await screen.findByLabelText("Search history")).toHaveValue("mountain");
		expect(scroll.scrollTop).toBe(417);
		fireEvent.click(screen.getByRole("radio", { name: "记录" }));
		await screen.findByText("Saved notes");
		expect(scroll.scrollTop).toBe(135);
	},
);

test("the transcript query stays out of the recording URL", async () => {
	render(
		<I18nextProvider i18n={i18n}>
			<MemoryRouter initialEntries={["/memory?view=recall"]}>
				<ShellProvider value={{ mode: "wide", left: null, meOpen: false }}>
					<RecordsPage />
				</ShellProvider>
			</MemoryRouter>
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByText("Open recording"));
	expect((await screen.findByText("mountain")).getAttribute("title")).not.toContain("mountain");
});

function openRecord(overrides: Partial<PersonalRecord>) {
	opened = { ...record, kind: "message", id: "message:1", saved: false, ...overrides };
	const tree = (
		<I18nextProvider i18n={i18n}>
			<MemoryRouter initialEntries={[`/memory?view=recall&record=${encodeURIComponent(opened.id)}`]}>
				<ShellProvider value={{ mode: "mobile", left: null, meOpen: false }}>
					<RecordsPage />
				</ShellProvider>
			</MemoryRouter>
		</I18nextProvider>
	);
	return render(tree);
}

test.each(["recording", "message", "photo", "attachment", "file", "place", "memory", "event", "item"] as const)(
	"an unmarked %s has a single one-tap bookmark, with a receipt",
	(kind) => {
		openRecord({ kind, id: `${kind}:1` });
		pin.mockImplementation((_body, callbacks) => callbacks.onSuccess());
		expect(screen.queryByRole("button", { name: "固定到顶部" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "记下" }));
		expect(pin).toHaveBeenCalledTimes(1);
		expect(pin).toHaveBeenCalledWith({ id: opened.id, saved: true }, expect.anything());
		expect(notice).toHaveBeenCalledWith({ key: opened.id, text: "已记到「记录」" });
	},
);

test.each([false, true])(
	"a saved source has one menu to toggle the pin without changing the saved date (pinned=%s)",
	(pinned) => {
		openRecord({ saved: true, pinned });
		fireEvent.click(screen.getByRole("button", { name: pinned ? "已固定" : "已记下" }));
		expect(pin).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("menuitem", { name: pinned ? "取消固定，保留记录" : "固定到顶部" }));
		expect(pin).toHaveBeenCalledWith({ id: opened.id, pinned: !pinned }, expect.anything());
	},
);

test.each([false, true])("removing a source undoes both marks without deleting the original (pinned=%s)", (pinned) => {
	openRecord({ saved: true, pinned });
	fireEvent.click(screen.getByRole("button", { name: pinned ? "已固定" : "已记下" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "从记录移出" }));
	expect(pin).toHaveBeenCalledWith({ id: opened.id, pinned: false, saved: false }, expect.anything());
});

test("an older pin-only source stays in Records after unpinning", () => {
	openRecord({ saved: false, pinned: true });
	fireEvent.click(screen.getByRole("button", { name: "已固定" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "取消固定，保留记录" }));
	expect(pin).toHaveBeenCalledWith({ id: opened.id, pinned: false, saved: true }, expect.anything());
});

test("a recurring plan can only be pinned, clearing any obsolete saved mark on unpin", () => {
	openRecord({
		kind: "item",
		pinned: true,
		saved: true,
		id: "item:sch_1",
		schedule: { kind: "daily", atTime: "08:00", weekdays: [], timezone: "Asia/Shanghai" },
	});
	expect(screen.queryByRole("button", { name: "记下" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "取消固定" }));
	expect(pin).toHaveBeenCalledWith({ id: opened.id, pinned: false, saved: false }, expect.anything());
	expect(screen.queryByRole("menu")).toBeNull();
});

test("a failed bookmark keeps the original action available", () => {
	openRecord({ kind: "recording", meetingId: "m" });
	pin.mockImplementation((_body, callbacks) => callbacks.onError());
	fireEvent.click(screen.getByRole("button", { name: "记下" }));
	expect(notice).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));
	expect(screen.getByRole("button", { name: "记下" })).toBeEnabled();
});
