// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { RecordFeed } from "./record-feed.tsx";

const calls = vi.hoisted(() => ({
	records: [] as PersonalRecord[],
	open: vi.fn(),
	original: vi.fn(),
	pick: vi.fn(),
	select: vi.fn(),
}));
vi.mock("./records-api.ts", () => ({ useRecords: () => ({ records: calls.records }) }));
vi.mock("./recall-media.tsx", () => ({ RecordMedia: () => null }));
vi.mock("./record-first.tsx", () => ({ FirstRecord: () => null }));
vi.mock("./recall-original.tsx", () => ({
	useOpenOriginal: () => calls.original,
	originalAction: () => "recall.work",
}));
vi.mock("../schedule-panel.tsx", () => ({ SchedulePanel: () => null }));
vi.mock("@yonder/ui-shell", async (importActual) => ({
	...(await importActual<typeof import("@yonder/ui-shell")>()),
	useSidePanel: () => ({ open: vi.fn() }),
}));

const i18n = createI18n("zh-CN");
const sample: PersonalRecord = {
	id: "note:1",
	at: "2025-12-15T09:12:02",
	kind: "note",
	title: "Sample",
	tags: [],
	attachments: [],
	pinned: false,
	saved: true,
};
function mount(...records: PersonalRecord[]) {
	calls.records = records;
	return render(
		<I18nextProvider i18n={i18n}>
			<RecordFeed onOpen={calls.open} onPick={calls.pick} onSelect={calls.select} onAdd={vi.fn()} onFiles={vi.fn()} />
		</I18nextProvider>,
	);
}
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

test("recurring cards show two verbatim items, their cadence and distinct ways back to the result and task", () => {
	const plan: PersonalRecord = {
		...sample,
		id: "item:sch_1",
		kind: "item",
		title: "Week",
		pinned: true,
		state: "paused",
		itemId: "run",
		text: "Preamble\n**Monday**\n- First event\n- Second event\n- Later event",
		schedule: { kind: "weekly", weekdays: [1], atTime: "09:00:00", timezone: "Asia/Shanghai" },
	};
	mount(plan);
	expect(screen.getByText("First event")).toBeTruthy();
	expect(screen.getByText("Second event")).toBeTruthy();
	expect(screen.queryByText(/Preamble|Later event/)).toBeNull();
	expect(screen.getByText(/周一 09:00 · 已暂停/)).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "查看结果" }));
	expect(calls.open).toHaveBeenCalledWith(plan);
	fireEvent.click(screen.getByRole("button", { name: "查看事项" }));
	expect(calls.original).toHaveBeenCalledWith(plan);
	fireEvent.click(screen.getByRole("button", { name: "添加固定内容" }));
	expect(calls.pick).toHaveBeenCalledOnce();
});

test.each(["photo", "recording", "note"] as const)(
	"the metadata outside a %s opens detail with its original time",
	(kind) => {
		const record: PersonalRecord = {
			...sample,
			kind,
			title: "Automatic photo filename",
			...(kind === "recording" ? { text: "Recording summary" } : {}),
			savedAt: "2025-12-24T00:26:14",
			attachments:
				kind === "recording"
					? []
					: [{ id: "a", kind: kind === "photo" ? "image" : "file", name: "A", size: 20, mimeType: "image/jpeg" }],
		};
		const { container } = mount(record);
		expect(screen.queryByText("Recording summary")).toBeNull();
		if (kind === "photo") expect(screen.queryByText("Automatic photo filename")).toBeNull();
		expect(container.querySelector(".record-meta time")?.getAttribute("datetime")).toBe(record.at);
		expect(container.querySelector(".record-date time")?.getAttribute("datetime")).toBe("2025-12-24");
		fireEvent.click(screen.getByText(kind === "photo" ? /拍摄/ : /09:12/));
		expect(calls.open).toHaveBeenCalledWith(record);
		fireEvent.click(screen.getByRole("button", { name: "从回看选" }));
		expect(calls.select).toHaveBeenCalledOnce();
	},
);
