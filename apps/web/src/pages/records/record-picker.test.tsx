// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PersonalRecord, PersonalRecordQuery } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { RecordPicker } from "./record-picker.tsx";

const calls = vi.hoisted(() => ({ change: vi.fn(), query: vi.fn() }));
const run: PersonalRecord = {
	id: "item:single",
	at: "2026-03-01T09:00:00",
	kind: "item",
	state: "completed",
	title: "Same title",
	tags: [],
	attachments: [],
	saved: false,
	pinned: false,
};
const plan: PersonalRecord = {
	...run,
	id: "item:sch_1",
	schedule: { kind: "daily", atTime: "08:00:00", weekdays: [], timezone: "Asia/Shanghai" },
	state: "active",
};
const photos: PersonalRecord = {
	...run,
	id: "note:album",
	kind: "note",
	title: "Internal filename",
	attachments: ["first", "second", "third"].map((name) => ({
		id: name,
		name,
		kind: "image",
		mimeType: "image/jpeg",
		size: 8,
	})),
};
vi.mock("./recall-rows.tsx", () => ({ RecordCover: () => null }));
vi.mock("./records-api.ts", () => ({
	useRecords: (query: PersonalRecordQuery) => {
		calls.query(query);
		return { records: query.mode === "schedules" ? [plan] : query.kind === "item" ? [run, plan] : [photos] };
	},
	useRecordActions: () => ({ change: { mutate: calls.change } }),
}));
const i18n = createI18n("zh-CN");
function open(pin: boolean) {
	render(
		<I18nextProvider i18n={i18n}>
			<RecordPicker pin={pin} onClose={vi.fn()} />
		</I18nextProvider>,
	);
}
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});
test("a pin defaults to the recurring plan, a single run stays independently selectable", () => {
	open(true);
	expect(calls.query).toHaveBeenCalledWith(expect.objectContaining({ view: "all", mode: "schedules" }));
	fireEvent.click(screen.getByText("每天 08:00 · 已启用"));
	expect(calls.change).toHaveBeenCalledWith({ id: plan.id, pinned: true }, expect.anything());
	fireEvent.click(screen.getByRole("button", { name: "单次记录" }));
	expect(screen.getAllByText(run.title)).toHaveLength(1);
	fireEvent.click(screen.getByText(run.title));
	expect(calls.change).toHaveBeenCalledWith({ id: run.id, pinned: true }, expect.anything());
});

test("choosing a group of photos keeps the source as a single record", () => {
	open(false);
	expect(screen.queryByText(photos.title)).toBeNull();
	fireEvent.click(screen.getByText("3 张照片"));
	expect(calls.change).toHaveBeenCalledWith({ id: photos.id, saved: true }, expect.anything());
});
