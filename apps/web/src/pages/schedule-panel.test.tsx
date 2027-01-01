// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ApiError } from "@yonder/api-client";
import type { Schedule } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { AskMainBotProvider } from "../app/ask-main-bot.tsx";
import { SchedulePanel } from "./schedule-panel.tsx";

const state = vi.hoisted(() => ({
	schedules: [] as Schedule[],
	bindings: [] as object[],
	pinned: false,
	change: vi.fn(),
	record: vi.fn(),
	remove: vi.fn((_id: string, _options?: unknown) => {}),
	close: vi.fn(),
	ask: vi.fn(),
	failure: null as Error | null,
}));
vi.mock("./records/records-api.ts", () => ({
	useRecord: (id: string) => {
		state.record(id);
		return { isSuccess: true, data: { id, pinned: state.pinned, saved: state.pinned, schedule: {} } };
	},
	useRecordActions: () => ({ change: { mutate: state.change } }),
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useSchedule: (id: string) => ({ data: state.schedules.find((plan) => plan.id === id), isError: false }),
	useWatches: () => ({ isSuccess: true, data: { connectors: [], recordBindings: state.bindings } }),
	useGoals: () => ({
		data: { items: [{ id: "goal", title: "Meeting", progress: "West gate", nextStep: "Check time" }] },
	}),
	useScheduleActions: () => ({
		remove: {
			mutate: (id: string) => void state.remove(id),
			isPending: false,
			isError: state.failure !== null,
			error: state.failure,
		},
	}),
}));
vi.mock("@yonder/ui-shell", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-shell")>()),
	useSidePanel: () => ({ open: vi.fn(), push: vi.fn(), back: vi.fn(), close: state.close }),
}));

const plan: Schedule = {
	id: "sch_1",
	conversationId: "cnv",
	title: "每日摘要",
	instruction: "看一下今天的安排",
	action: "task",
	message: null,
	kind: "daily",
	at: "09:00",
	weekdays: [],
	timezone: "Asia/Shanghai",
	status: "active",
	nextRunAt: "2026-11-24T01:00:00.000Z",
	lastRunAt: "2026-11-23T01:00:00.000Z",
	lastResult: "reported",
	createdBy: "user",
	recentRuns: [
		{
			id: "run_1",
			scheduledFor: "2026-11-23T01:00:00.000Z",
			startedAt: "2026-11-23T01:00:01.000Z",
			result: "reported",
		} as Schedule["recentRuns"][number],
	],
	createdAt: "2026-11-01T00:00:00.000Z",
	version: 1,
	goalId: null,
};

function Destination() {
	const { pathname, state } = useLocation();
	return (
		<output>
			{pathname}
			{state?.statusMessageId && `#${state.statusMessageId}`}
		</output>
	);
}

function show(path = "/") {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<AskMainBotProvider value={state.ask}>
				<MemoryRouter initialEntries={[path]}>
					<SchedulePanel scheduleId={plan.id} />
					<Destination />
				</MemoryRouter>
			</AskMainBotProvider>
		</I18nextProvider>,
	);
}

beforeEach(() => {
	state.schedules = [plan];
	state.bindings = [];
	state.failure = null;
	state.pinned = false;
	state.change.mockClear();
	for (const fn of [state.remove, state.close, state.ask]) fn.mockClear();
});

const latest = {
	id: "run_1",
	scheduledFor: "2026-11-23T09:00:00+08:00",
	startedAt: "2026-11-23T01:00:01.000Z",
	result: "reported",
	reason: null,
	itemId: "this/week",
	outputMessageId: "source",
} as const;

test("the latest result opens the task directly and leaves the source message in run history", () => {
	state.schedules = [{ ...plan, recentRuns: [latest] }];
	show();
	expect(screen.getByRole("button", { name: /View message/ })).not.toBeVisible();
	const result = screen.getByRole("button", { name: /Latest · Reported/ });
	expect(result).toBeVisible();
	fireEvent.click(result);
	expect(screen.getByRole("status")).toHaveTextContent("/tasks/this%2Fweek");
	fireEvent.click(screen.getByText("Schedule details"));
	expect(screen.getAllByText(/Latest/)).toHaveLength(1);
	const original = screen.getByRole("button", { name: /View message/ });
	expect(original).toBeVisible();
	fireEvent.click(original);
	expect(screen.getByRole("status")).toHaveTextContent("/messages/cnv#source");
	fireEvent.click(screen.getByRole("button", { name: /View task/ }));
	expect(screen.getByRole("status")).toHaveTextContent("/tasks/this%2Fweek");
});

test("an older execution cannot stand in for a newer outcome, but remains accessible in history", () => {
	const { outputMessageId: _, ...run } = latest;
	state.schedules = [{ ...plan, lastRunAt: "2026-11-24T01:00:00Z", recentRuns: [run] }];
	show();
	expect(screen.getByRole("button", { name: /View task/ })).not.toBeVisible();
	fireEvent.click(screen.getByText("Schedule details"));
	expect(screen.getAllByText(/Latest/)).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", { name: /View task/ }));
	expect(screen.getByRole("status")).toHaveTextContent("/tasks/this%2Fweek");
});

test("a message-only run jumps to the original in the open chat, without creating an item", () => {
	const { itemId: _, ...run } = latest;
	state.schedules = [{ ...plan, recentRuns: [run] }];
	const jump = vi.fn();
	window.addEventListener("yonder:message-jump", jump, { once: true });
	show("/messages/cnv");
	fireEvent.click(screen.getByText("Schedule details"));
	expect(screen.queryByRole("button", { name: /View task/ })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /View message/ }));
	expect(jump).toHaveBeenCalledWith(
		expect.objectContaining({ detail: { conversationId: "cnv", messageId: "source" } }),
	);
	expect(state.close).toHaveBeenCalledOnce();
});

test.each([undefined, false, true])(
	"a bound check exposes the full saved instructions and only labels confirmed reporting plans (%s)",
	(reportOnly) => {
		const instruction = `${"Existing task. ".repeat(16)}\nOnly report if attendance changed.`;
		state.schedules = [{ ...plan, goalId: "goal", instruction }];
		state.bindings = [
			{
				scheduleId: plan.id,
				scheduleVersion: plan.version,
				goalId: "goal",
				reportOnly,
				name: "Calendar",
				baselineReady: true,
			},
		];
		show();
		const heading = screen.getByText(reportOnly ? "Notification criteria" : "Plan instructions");
		const saved = screen.getByText("Full instructions saved with this plan");
		expect(saved).not.toBeVisible();
		expect(Boolean(screen.queryByText(/decide whether to notify/))).toBe(reportOnly === true);
		fireEvent.click(heading);
		expect(saved).toBeVisible();
		expect(saved.nextElementSibling?.textContent).toBe(instruction);
		expect(saved.nextElementSibling).toBeVisible();
		expect(state.ask).not.toHaveBeenCalled();
	},
);

test("the menu includes pinning and edit fills the main Bot draft", () => {
	show();
	expect(screen.getByText("Recent runs")).not.toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
		"Edit",
		"Pin to the top of Highlights",
		"Delete",
	]);
	fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
	expect(state.ask).toHaveBeenCalledWith("Change the scheduled task 「每日摘要」 to: ");
});

test("deleting asks first", () => {
	show();
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
	expect(state.remove).not.toHaveBeenCalled();
	fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
	expect(state.remove).toHaveBeenCalledWith(plan.id);
});

test("a paused plan says so in one word, with no pause or resume control", () => {
	state.schedules = [{ ...plan, status: "paused" }];
	show();
	expect(screen.getByText("Paused")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	for (const name of ["Pause", "Resume"]) expect(screen.queryByRole("menuitem", { name })).toBeNull();
});

test("a refused delete says the server's real reason", () => {
	state.failure = new ApiError({ code: "rate_limited", status: 429, message: "rate_limited" });
	show();
	expect(screen.getByRole("alert")).toHaveTextContent("Too many attempts. Try again later.");
});

test("only the linked watch shows progress, the schedule shows actual run results", () => {
	state.schedules = [
		{
			...plan,
			goalId: "goal",
			progressHistory: [{ id: "past", at: "2026-11-22T01:00:00Z", text: "East gate was proposed" }],
		},
	];
	show();
	expect(screen.queryByText("West gate")).toBeNull();
	expect(screen.queryByText("East gate was proposed")).toBeNull();
	expect(screen.getByText("Meeting")).toBeVisible();
	expect(screen.getByText(/Latest · Reported/)).toBeVisible();
	fireEvent.click(screen.getByText("Schedule details"));
	expect(screen.getByText("Latest")).toBeVisible();
});

test.each([false, true])("toggle Records pin for the schedule itself (pinned=%s)", (pinned) => {
	state.pinned = pinned;
	show();
	expect(state.record).toHaveBeenCalledWith("item:sch_1");
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	fireEvent.click(
		screen.getByRole("menuitem", {
			name: pinned ? "Unpin and remove from Highlights" : "Pin to the top of Highlights",
		}),
	);
	expect(state.change).toHaveBeenCalledWith(
		{ id: "item:sch_1", pinned: !pinned, ...(pinned && { saved: false }) },
		expect.anything(),
	);
});
