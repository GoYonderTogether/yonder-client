// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { Schedule } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { TasksList } from "./tasks-page.tsx";

const state = vi.hoisted(() => ({
	schedules: [] as Schedule[],
	loading: false,
	loadError: false,
}));

vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useSchedules: () => ({ data: { items: state.schedules } }),
	useWatches: () => ({
		data: state.loading || state.loadError ? undefined : { connectors: [], schedules: state.schedules, goals: [] },
		isLoading: state.loading,
		isError: state.loadError,
		refetch: async () => {},
	}),
	useUnreadItems: () => ({}),
	useItems: () => ({ data: { pages: [] }, isLoading: false, isError: false }),
	useArchivedItems: () => ({ data: undefined, isLoading: false, isError: false, isSuccess: false }),
	useItemListAction: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), reset: vi.fn(), isPending: false }),
	useContacts: () => ({ data: { items: [] } }),
	useGoals: () => ({ data: { items: [] }, isLoading: false, isError: false }),
}));

vi.mock("@yonder/ui-shell", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-shell")>()),
	useSidePanel: () => ({ open: vi.fn(), push: vi.fn(), back: vi.fn(), close: vi.fn() }),
}));

const plan: Schedule = {
	id: "sch_1",
	conversationId: "cnv_1",
	title: "每日摘要",
	instruction: "看一下今天的安排",
	action: "task",
	message: null,
	kind: "daily",
	at: "09:00",
	weekdays: [],
	timezone: "Asia/Shanghai",
	status: "active",
	nextRunAt: "2026-11-18T01:00:00.000Z",
	lastRunAt: null,
	lastResult: null,
	createdBy: "user",
	recentRuns: [],
	createdAt: "2026-11-01T00:00:00.000Z",
	version: 1,
	goalId: null,
};

function show(scheduled: boolean, onAddItem: () => void, onAddGoal: () => void) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<TasksList
				scheduled={scheduled}
				onChange={() => {}}
				onOpenItem={() => {}}
				onAddItem={onAddItem}
				onAddGoal={onAddGoal}
			/>
		</I18nextProvider>,
	);
}

test("the watch tab lists the recurring plans it is given", () => {
	state.schedules = [
		plan,
		{ ...plan, id: "once", kind: "once", title: "取照片" },
		{ ...plan, id: "old", status: "ended", title: "过去的计划" },
	];
	show(true, vi.fn(), vi.fn());
	expect(screen.getByText("每日摘要")).toBeVisible();
	expect(screen.getByText("取照片")).toBeVisible();
	expect(screen.queryByText("过去的计划")).toBeNull();
	expect(screen.getByRole("heading", { name: "Plans and reminders" })).toBeVisible();
});

test("「+」 asks the main Bot with the sentence of the segment on screen", () => {
	const addItem = vi.fn();
	const addGoal = vi.fn();
	const view = show(false, addItem, addGoal);
	fireEvent.click(screen.getByRole("button", { name: "Create" }));
	expect(addItem).toHaveBeenCalledOnce();
	view.unmount();
	show(true, addItem, addGoal);
	fireEvent.click(screen.getByRole("button", { name: "Create" }));
	expect(addGoal).toHaveBeenCalledOnce();
	expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

test("the watch tab still renders while its read is loading or failed", () => {
	for (const pending of ["loading", "loadError"] as const) {
		state[pending] = true;
		try {
			const view = show(true, vi.fn(), vi.fn());
			expect(screen.getByRole("button", { name: "Create" })).toBeVisible();
			view.unmount();
		} finally {
			state[pending] = false;
		}
	}
});
