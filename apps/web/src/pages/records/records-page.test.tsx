// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { ShellProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { RecordsPage } from "./records-page.tsx";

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
	useRecordActions: () => ({ change: {}, remove: {} }),
}));
vi.mock("@yonder/ui-data", () => ({ usePerson: () => undefined }));
vi.mock("../memory/memory-home.tsx", () => ({ MemoryColumn: () => null }));
vi.mock("./record-feed.tsx", () => ({ RecordFeed: () => <p>Saved notes</p> }));
vi.mock("./record-picker.tsx", () => ({ RecordPicker: () => null }));
vi.mock("./record-composer.tsx", () => ({ RecordComposer: () => null }));
vi.mock("./recall-detail.tsx", () => ({ RecallDetail: () => <p>Note details</p> }));
vi.mock("./recall-view.tsx", () => ({
	RecallView: ({ onOpen }: { onOpen: (record: PersonalRecord) => void }) => (
		<>
			<input aria-label="Search history" />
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
		fireEvent.click(screen.getByRole("link", { name: "回看" }));
		const search = await screen.findByLabelText("Search history");
		fireEvent.change(search, { target: { value: "mountain" } });
		scroll.scrollTop = 417;
		fireEvent.scroll(scroll);
		fireEvent.click(screen.getByText("Open result"));
		await screen.findByText("Note details");
		expect(scroll.scrollTop).toBe(0);
		fireEvent.click(screen.getByRole("button", { name: "返回" }));
		expect(await screen.findByLabelText("Search history")).toHaveValue("mountain");
		expect(scroll.scrollTop).toBe(417);
		fireEvent.click(screen.getByRole("button", { name: "返回" }));
		await screen.findByText("Saved notes");
		expect(scroll.scrollTop).toBe(135);
	},
);
