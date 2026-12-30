// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Goal, Schedule } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";
import { AskMainBotProvider } from "../app/ask-main-bot.tsx";
import { GoalPanel } from "./goal-panel.tsx";

const model = vi.hoisted(() => ({
	goals: [] as Goal[],
	plan: undefined as Schedule | undefined,
	bindings: [] as object[],
	push: vi.fn(),
	change: vi.fn(),
	remove: vi.fn(),
	close: vi.fn(),
	ask: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useWatches: () => ({ isSuccess: true, data: { connectors: [], recordBindings: model.bindings } }),
	useGoals: () => ({ data: { items: model.goals }, isError: false }),
	useSchedule: () => ({ data: model.plan }),
	useSchedules: () => ({
		data: { items: model.plan ? [{ ...model.plan, goalId: "goal_events" }] : [] },
		refetch: async () => {},
	}),
	useChangeGoal: () => ({ mutate: model.change, isPending: false, error: null }),
	useRemoveGoal: () => ({ mutate: model.remove, isPending: false, error: null }),
}));
vi.mock("@yonder/ui-shell", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-shell")>()),
	useSidePanel: () => ({ open: vi.fn(), push: model.push, back: vi.fn(), close: model.close }),
}));

const goal: Goal = {
	id: "goal_events",
	botId: "bot",
	conversationId: "cnv",
	title: "关注武汉 AI 活动",
	outcome: "每周知道有哪些活动",
	progress: "找到了两场",
	nextStep: "周五再看一次",
	state: "active",
	system: null,
	changedAt: "2026-11-20T00:00:00Z",
};

function show() {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<AskMainBotProvider value={model.ask}>
				<GoalPanel goalId={goal.id} />
			</AskMainBotProvider>
		</I18nextProvider>,
	);
}

function menu(names: string[]) {
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	return names.map((name) => screen.getByRole("menuitem", { name }));
}

beforeEach(() => {
	model.plan = undefined;
	model.bindings = [];
	for (const fn of [model.change, model.remove, model.close, model.ask, model.push]) fn.mockReset();
});

test("a bound goal opens its actual schedule instead of presenting the truncated outcome as the full request", () => {
	const outcome = "x".repeat(130);
	model.goals = [{ ...goal, outcome }];
	model.plan = {
		id: "real",
		conversationId: goal.conversationId,
		title: "Daily check",
		version: 2,
		goalId: goal.id,
		kind: "daily",
		status: "active",
		action: "task",
		at: "09:00",
		message: null,
		weekdays: [],
		timezone: "Asia/Shanghai",
		nextRunAt: "2026-12-31T01:00:00Z",
		lastRunAt: null,
		lastResult: null,
		createdBy: "user",
		recentRuns: [],
		createdAt: "2026-12-30T01:00:00Z",
		instruction: outcome + " Only report changes.",
		progressHistory: [],
	};
	model.bindings = [
		{
			scheduleId: "real",
			scheduleVersion: 2,
			goalId: goal.id,
			name: "Calendar",
			baselineReady: true,
			reportOnly: true,
		},
	];
	show();
	expect(screen.queryByText(outcome)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /View notification criteria/ }));
	expect(model.push).toHaveBeenCalledWith(expect.objectContaining({ key: "schedule:real" }));
	expect(model.ask).not.toHaveBeenCalled();
});

test("a proposed goal is an idea: the panel offers no way to confirm or decline it", () => {
	model.goals = [{ ...goal, state: "proposed" }];
	show();
	expect(screen.queryByRole("button", { name: "More" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Confirm goal" })).toBeNull();
	expect(screen.queryByRole("button", { name: "No thanks" })).toBeNull();
});

test("an active goal offers exactly mark done, rename, edit and delete", () => {
	model.goals = [goal];
	show();
	expect(screen.getByText("找到了两场")).toBeVisible();
	expect(screen.getByText("周五再看一次")).toBeVisible();
	const items = menu(["Mark done", "Rename", "Edit", "Delete"]);
	expect(screen.getAllByRole("menuitem")).toHaveLength(4);
	fireEvent.click(items[0] as HTMLElement);
	expect(model.change).toHaveBeenLastCalledWith({ id: goal.id, action: "complete" }, expect.any(Object));
});

test("edit puts one sentence in the main Bot's draft — no form opens", () => {
	model.goals = [goal];
	show();
	menu([]);
	fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
	expect(model.ask).toHaveBeenCalledWith("Change the goal 「关注武汉 AI 活动」 to: ");
	expect(screen.queryByRole("textbox")).toBeNull();
});

test("delete asks once, then deletes the goal and closes its panel", () => {
	model.goals = [goal];
	show();
	menu([]);
	fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
	expect(model.remove).not.toHaveBeenCalled();
	fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
	expect(model.remove).toHaveBeenCalledWith(goal.id, expect.any(Object));
});

test("a finished goal offers reopen, rename, edit and delete", () => {
	model.goals = [{ ...goal, state: "achieved" }];
	show();
	menu([]);
	expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
		"Reopen goal",
		"Rename",
		"Edit",
		"Delete",
	]);
	fireEvent.click(screen.getByRole("menuitem", { name: "Reopen goal" }));
	expect(model.change).toHaveBeenLastCalledWith({ id: goal.id, action: "reopen" }, expect.any(Object));
});

test("pause, resume, stop and hand-off are no longer app controls", () => {
	model.goals = [{ ...goal, state: "paused" }];
	show();
	menu([]);
	for (const name of ["Pause", "Resume", "Stop", "Transfer"]) {
		expect(screen.queryByRole("menuitem", { name })).toBeNull();
	}
	// The transfer history the Bot recorded still reads.
	expect(screen.getByRole("button", { name: "More" })).toBeVisible();
});

test.each([true, false])("only reads dated history from a matching goal (%s)", (matches) => {
	model.goals = [goal];
	model.plan = {
		id: "plan",
		title: "Every morning",
		goalId: matches ? goal.id : "another",
		kind: "daily",
		at: "09:00",
		progressHistory: ["找到了两场", "原来只有一场", "原来只有一场"].map((text, i) => ({
			id: String(i),
			at: new Date(Date.UTC(2026, 10, 20 - i)).toISOString(),
			text,
		})),
	} as Schedule;
	const { container } = show();
	expect(screen.getAllByText("找到了两场")).toHaveLength(1);
	expect(screen.queryAllByText("原来只有一场")).toHaveLength(matches ? 1 : 0);
	expect(container.querySelectorAll("time")).toHaveLength(matches ? 2 : 0);
});
