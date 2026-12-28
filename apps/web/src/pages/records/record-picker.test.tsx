// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PersonalRecord, PersonalRecordQuery } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { RecordPicker } from "./record-picker.tsx";

const calls = vi.hoisted(() => ({ change: vi.fn(), query: vi.fn(), notice: vi.fn() }));
vi.mock("../../features/shared/notice.tsx", () => ({ useAppNotice: () => calls.notice }));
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
vi.mock("./records-api.ts", () => ({
	useRecords: (query: PersonalRecordQuery) => {
		calls.query(query);
		return {
			records: [
				run,
				plan,
				{ ...plan, id: "item:sch_old", title: "Old plan", pinned: true, saved: true, state: "paused" },
				{ ...plan, id: "item:sch_2", title: "   " },
			],
		};
	},
	useRecordActions: () => ({ change: { mutate: calls.change } }),
}));
const i18n = createI18n("zh-CN");
function open() {
	render(
		<I18nextProvider i18n={i18n}>
			<RecordPicker onClose={vi.fn()} />
		</I18nextProvider>,
	);
}
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});
test("only named recurring plans appear in the pin sheet, without navigation or past runs", () => {
	open();
	expect(calls.query).toHaveBeenCalledWith(expect.objectContaining({ view: "all", mode: "schedules" }));
	expect(screen.getAllByText(plan.title)).toHaveLength(1);
	expect(screen.queryByText("单次记录")).toBeNull();
	expect(screen.queryByRole("searchbox")).toBeNull();
	expect(screen.getAllByText("每天 08:00 · 已启用")).toHaveLength(1);
	fireEvent.click(screen.getByText("每天 08:00 · 已启用"));
	expect(calls.change).toHaveBeenCalledWith({ id: plan.id, pinned: true }, expect.anything());
});

test("the plan picker clears old saved flags when unpinning and reports success", () => {
	calls.change.mockImplementationOnce((_body, options) => options.onSuccess());
	open();
	fireEvent.click(screen.getByText("Old plan"));
	expect(calls.change).toHaveBeenCalledWith({ id: "item:sch_old", pinned: false, saved: false }, expect.anything());
	expect(calls.notice).toHaveBeenCalledWith({ key: "item:sch_old", text: "已取消固定" });
});
