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
vi.mock("./records-api.ts", () => ({
	useRecord: () => ({ data: record }),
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
afterEach(cleanup);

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
		fireEvent.click(screen.getByRole("button", { name: "固定到记录" }));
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
