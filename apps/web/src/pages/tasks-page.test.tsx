// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { Goal, Schedule } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { TasksList } from "./tasks-page.tsx";

const state = vi.hoisted(() => ({
	schedules: [] as Schedule[],
	goals: [] as Goal[],
	loading: false,
	loadError: false,
}));

vi.mock("../features/me/connectors/connector-follow-ups.tsx", () => ({ ConnectorFollowUps: () => null }));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useSchedules: () => ({ data: { items: state.schedules } }),
	useGoals: () => ({ data: { items: state.goals } }),
	useWatches: () => ({
		data: state.loading || state.loadError ? undefined : { connectors: [], schedules: state.schedules, goals: [] },
		isLoading: state.loading,
		isError: state.loadError,
		refetch: async () => {},
	}),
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

function show(onAddGoal: () => void) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<TasksList onManage={vi.fn()} onOpenItem={() => {}} onAddGoal={onAddGoal} />
		</I18nextProvider>,
	);
}

test("the watch tab lists the recurring plans it is given", () => {
	state.schedules = [
		plan,
		{ ...plan, id: "once", kind: "once", title: "取照片" },
		{ ...plan, id: "old", status: "ended", title: "过去的计划" },
	];
	show(vi.fn());
	expect(screen.getByText("每日摘要")).toBeVisible();
	expect(screen.getByText("取照片")).toBeVisible();
	expect(screen.queryByText("过去的计划")).toBeNull();
	expect(screen.getByRole("heading", { name: "Scheduled" })).toBeVisible();
});

test("ended follows the account results and keeps paused, archived and supporting rows separate", () => {
	state.goals = [
		{ id: "g", title: "签约", state: "achieved", changedAt: "2026-12-01T11:00:00Z" },
		{ id: "s", title: "收尾", state: "stopped", changedAt: "2026-11-01T10:00:00Z" },
		{ id: "p", title: "对账", state: "paused" },
	] as Goal[];
	state.schedules = [
		{ ...plan, id: "linked", goalId: "g", title: "签约计划", status: "ended" },
		{ ...plan, id: "past", title: "取照片", status: "ended", lastRunAt: "2026-12-02T11:00:00Z" },
		{ ...plan, id: "hidden", title: "归档", status: "ended", archived: true },
	];
	show(vi.fn());
	expect(screen.getByText("对账")).toBeVisible();
	fireEvent.click(screen.getByRole("radio", { name: "Ended" }));
	expect(screen.getAllByText(/^(签约|收尾|取照片)$/).map((row) => row.textContent)).toEqual(["取照片", "签约", "收尾"]);
	expect(screen.queryByText(/签约计划|归档|对账|Automatic imports/)).toBeNull();
	fireEvent.click(screen.getByRole("radio", { name: "Ongoing" }));
	expect(screen.getByText("对账")).toBeVisible();
	state.goals = [];
	state.schedules = [];
});

test("an empty history has a separate message", () => {
	state.schedules = [plan];
	show(vi.fn());
	fireEvent.click(screen.getByRole("radio", { name: "Ended" }));
	expect(screen.getByText("No ended follow-ups")).toBeVisible();
});

test("the only create action starts a new watch", () => {
	const addGoal = vi.fn();
	show(addGoal);
	expect(screen.getByRole("radio", { name: "Ongoing" })).toBeChecked();
	fireEvent.click(screen.getByRole("button", { name: "Create" }));
	expect(addGoal).toHaveBeenCalledOnce();
	expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

test("the watch tab still renders while its read is loading or failed", () => {
	for (const pending of ["loading", "loadError"] as const) {
		state[pending] = true;
		try {
			const view = show(vi.fn());
			expect(screen.getByRole("button", { name: "Create" })).toBeVisible();
			view.unmount();
		} finally {
			state[pending] = false;
		}
	}
});
