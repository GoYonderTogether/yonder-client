// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ConnectorWatchItem, Goal, Schedule, ScheduledRecordBinding } from "@yonder/protocol";
import { ApiError } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test, vi } from "vitest";
import { ProductLinkContext, useProductLinks } from "../app/product-links.ts";
import { upcomingPlans } from "./memory/upcoming-plans.tsx";
import { MessageContent } from "./message-content.tsx";
import { WatchSource } from "./watch-origin.tsx";
import { WatchesTab } from "./watches-tab.tsx";

const state = vi.hoisted(() => ({
	open: vi.fn(),
	watches: { refetch: vi.fn(), error: null as ApiError | null },
	tracked: { refetch: vi.fn(), error: null as ApiError | null, data: undefined as { items: Goal[] } | undefined },
	schedules: { refetch: vi.fn(), error: null as ApiError | null, data: undefined as { items: Schedule[] } | undefined },
	goals: [] as Goal[],
	connectors: [] as ConnectorWatchItem[] | undefined,
	plans: [] as Schedule[],
	bindings: [] as ScheduledRecordBinding[],
}));

vi.mock("../features/me/connectors/connector-follow-ups.tsx", () => ({ ConnectorFollowUps: () => null }));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useData: () => ({ realtime: { subscribeEvents: () => () => {} } }),
	useSchedules: () => ({ ...state.schedules, isSuccess: !state.schedules.error }),
	useGoals: () => ({ ...state.tracked, isSuccess: !state.tracked.error }),
	useDevices: () => ({ data: { items: [{ id: "dev_1", name: "MacBook Pro", status: "offline" }] } }),
	useWatches: () => ({
		data: { connectors: state.connectors, schedules: state.plans, goals: state.goals, recordBindings: state.bindings },
		isLoading: false,
		...state.watches,
		isError: !!state.watches.error,
		isSuccess: !state.watches.error,
	}),
}));

vi.mock("@yonder/ui-shell", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-shell")>()),
	useSidePanel: () => ({ open: state.open, push: vi.fn(), back: vi.fn(), close: vi.fn() }),
}));

function watchList(locale: "en" | "zh-CN", onOpenItem = vi.fn()) {
	return (
		<I18nextProvider i18n={createI18n(locale)}>
			<WatchesTab onManage={vi.fn()} onOpenItem={onOpenItem} />
		</I18nextProvider>
	);
}

function show(locale: "en" | "zh-CN", onOpenItem = vi.fn()) {
	return render(watchList(locale, onOpenItem));
}

const connector = (overrides: Partial<ConnectorWatchItem> = {}): ConnectorWatchItem => ({
	connectorId: "apple-notes",
	name: "apple-notes",
	deviceId: "dev_1",
	deviceName: "MacBook Pro",
	online: true,
	status: "quiet",
	lastCheckedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
	lastCheckOutcome: "no_change",
	lastCheckCount: 0,
	sessionId: "cnv_1",
	...overrides,
});

test("a quiet connector says when it last looked and found nothing", () => {
	state.connectors = [connector()];
	show("en");
	expect(screen.getByRole("heading", { name: "Automatic imports Manage" })).toBeVisible();
	expect(screen.getByText("No changes")).toBeVisible();
	expect(screen.getByText("MacBook Pro").closest("[data-device-reference]")).toHaveAttribute(
		"data-device-reference",
		"offline",
	);
	expect(screen.getByText("Last checked 20 minutes ago")).toBeVisible();
	// A quiet watch never raises a dot (SPEC §3.2).
	expect(screen.queryByText("1")).toBeNull();
});

test("a connector on another device names it, so the phone does not read it as its own fault", () => {
	state.connectors = [connector({ online: false, status: "paused" })];
	show("en");
	expect(screen.getByText("MacBook Pro").closest("button")).toHaveTextContent("MacBook Pro · Device offline");
	expect(screen.getByText("Paused")).toBeVisible();
	expect(screen.getByText("Last checked 20 minutes ago")).toBeVisible();
	expect(screen.getByText("No changes")).toBeVisible();
});

test("a probe may discover new items but cannot claim they were imported", () => {
	state.connectors = [connector({ lastCheckOutcome: "enqueued", lastCheckCount: 3, status: "syncing" })];
	show("zh-CN");
	expect(screen.getByText("发现新内容")).toBeVisible();
	expect(screen.getByText("最近检查 20分钟前")).toBeVisible();
	expect(screen.queryByText(/正在整理|同步了/)).toBeNull();
});

test("a second change after the daily pass is pending, not already imported", () => {
	state.connectors = [connector({ lastCheckOutcome: null, lastCheckCount: 2 })];
	show("zh-CN");
	expect(screen.getByText("发现变化，待整理")).toBeVisible();
	expect(screen.queryByText(/暂无检查记录|正在整理|同步了/)).toBeNull();
});

test("an account with nothing watched says so", () => {
	state.connectors = [];
	const { container } = show("en");
	expect(screen.getByText("No ongoing follow-ups")).toBeVisible();
	expect(container.querySelector('[data-empty-state] svg[data-tab-icon="tasks"]')).toHaveAttribute("fill", "none");
});

test("one history per source, hiding query-only and write grants from older responses", () => {
	const open = vi.fn();
	state.connectors = [
		connector({ online: false, status: "paused", lastCheckedAt: null }),
		connector({ deviceId: "dev_2", deviceName: "iPhone" }),
		connector({ connectorId: "apple-notes-write", sessionId: null }),
		connector({ connectorId: "apple-contacts", sessionId: null }),
		connector({ connectorId: "apple-calendar", status: "idle", sessionId: "cnv_2", lastCheckedAt: null }),
	];
	show("zh-CN", open);
	expect(screen.getAllByText("Apple 备忘录")).toHaveLength(1);
	expect(screen.getByText("Apple 日历")).toBeVisible();
	expect(screen.getByText("首次整理尚未完成")).toBeVisible();
	expect(screen.queryByText(/设备离线|通讯录|修改 Apple/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /Apple 备忘录.*没有新变化/ }));
	expect(open).toHaveBeenCalledWith("cnv_1");
	expect(screen.getAllByRole("button")).toHaveLength(3);
});

test("a paused import or failed probe does not imply the device is currently offline", () => {
	state.connectors = [
		connector({ status: "paused" }),
		connector({ connectorId: "apple-calendar", lastCheckOutcome: "device_offline" }),
	];
	show("zh-CN");
	expect(screen.getByRole("button", { name: /已暂停.*MacBook Pro/ })).toBeVisible();
	expect(screen.getByText(/上次未能连接/)).toBeVisible();
	expect(screen.queryByText(/离线/)).toBeNull();
});

test("a failed check is distinct from no changes", () => {
	state.connectors = [connector({ lastCheckOutcome: "error" })];
	show("en");
	expect(screen.getByText(/Last check failed/)).toBeVisible();
	expect(screen.queryByText(/No changes/)).toBeNull();
});

test("a response without connectors still renders the empty watch list", () => {
	state.connectors = undefined;
	show("en");
	expect(screen.getByText("No ongoing follow-ups")).toBeVisible();
});

test("plans precede sources and a paused plan does not promise a next run", () => {
	state.plans = [
		{
			id: "plan",
			title: "检查报名",
			kind: "daily",
			at: "12:00",
			status: "paused",
			nextRunAt: "2040-12-01T00:00:00Z",
		} as Schedule,
	];
	state.connectors = [connector()];
	show("zh-CN");
	expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["定时", "自动整理管理"]);
	expect(screen.getByRole("button", { name: /已暂停.*每天 12:00/ })).toBeVisible();
	expect(screen.queryByText(/下次/)).toBeNull();
});

test("list keeps paused and missed states sorted after due plans while timeline shows only future active plans", () => {
	const now = new Date("2026-12-21T06:00:00.000Z");
	const i18n = createI18n("zh-CN");
	const base: Omit<Schedule, "id" | "title" | "status" | "nextRunAt"> = {
		conversationId: "cnv_1",
		goalId: null,
		instruction: "检查状态",
		action: "task",
		message: null,
		kind: "daily",
		at: "09:00",
		weekdays: [],
		timezone: "Asia/Shanghai",
		archived: false,
		lastRunAt: null,
		lastResult: null,
		createdBy: "user",
		recentRuns: [],
		createdAt: "2026-12-01T00:00:00.000Z",
		version: 1,
	};
	state.plans = [
		{ ...base, id: "later", title: "未来较晚", status: "active", nextRunAt: "2040-12-02T00:00:00.000Z" },
		{
			...base,
			id: "paused",
			title: "已暂停计划",
			at: "12:00",
			status: "paused",
			nextRunAt: "2040-12-01T00:00:00.000Z",
		},
		{
			...base,
			id: "missed",
			title: "已错过计划",
			at: "15:00",
			status: "missed",
			nextRunAt: "2040-12-01T00:00:00.000Z",
		},
		{ ...base, id: "ended", title: "已结束计划", status: "ended", nextRunAt: "2040-12-01T00:00:00.000Z" },
		{
			...base,
			id: "archived",
			title: "已归档计划",
			status: "active",
			archived: true,
			nextRunAt: "2040-12-01T00:00:00.000Z",
		},
		{ ...base, id: "past", title: "已过期", status: "active", nextRunAt: "2020-01-01T00:00:00.000Z" },
		{ ...base, id: "sooner", title: "未来较早", status: "active", nextRunAt: "2040-12-01T00:00:00.000Z" },
	];
	state.connectors = [];

	show("zh-CN");
	const titles = screen
		.getAllByText(/^(未来较晚|未来较早|已过期|已暂停计划|已错过计划)$/)
		.map((node) => node.textContent);
	expect(titles).toEqual(["已过期", "未来较早", "未来较晚", "已暂停计划", "已错过计划"]);
	expect(screen.getByText(i18n.t("tasks.paused"))).toBeVisible();
	expect(screen.getByText("每天 12:00")).toBeVisible();
	expect(screen.getByText(i18n.t("tasks.resultMissed"))).toBeVisible();
	expect(screen.getByText("每天 15:00")).toBeVisible();
	expect(screen.queryByText("已结束计划")).toBeNull();
	expect(screen.queryByText("已归档计划")).toBeNull();

	expect(upcomingPlans(state.plans, now)).toEqual([
		{ id: "sooner", title: "未来较早", at: new Date("2040-12-01T00:00:00.000Z") },
		{ id: "later", title: "未来较晚", at: new Date("2040-12-02T00:00:00.000Z") },
	]);
});

test("event-driven goals remain visible and a supporting schedule is not a second watch", () => {
	state.goals = [
		{ id: "g", state: "active", title: "New events", progress: "Two found" },
		{ id: "h", state: "active", title: "Monitor venues" },
	] as Goal[];
	state.plans = [{ id: "p", goalId: "h", status: "active", title: "Daily check" }] as Schedule[];
	state.connectors = [];
	show("en");
	expect(screen.getByText("New events")).toBeVisible();
	expect(screen.getByText("Two found")).toBeVisible();
	expect(screen.getByText("Monitor venues")).toBeVisible();
	expect(screen.queryByText("Daily check")).toBeNull();
	state.goals = [];
});

test("only the current plan version and goal can show a private source and a notification check", () => {
	const first = {
		scheduleId: "p",
		scheduleVersion: 2,
		goalId: "g",
		name: "笔记",
		connectorId: "custom:notes",
		connectionId: "connection",
		deviceId: "laptop",
		revision: 2,
		baselineReady: true,
		pollFailed: false,
		lastPollAt: "2026-10-03T12:00:00Z",
		pollCount: 0,
		sourceSyncedAt: null,
		sourceFailedAt: null,
		historyPending: true,
	};
	state.goals = [
		{ id: "g", state: "active", title: "复盘", outcome: "原始委托原文" },
		{ id: "other", state: "active", title: "复盘", outcome: "同名未绑定的委托" },
	] as Goal[];
	state.plans = [
		{
			id: "p",
			goalId: "g",
			title: "定时复盘",
			version: 2,
			status: "active",
			kind: "daily",
			at: "09:00",
			action: "task",
			lastResult: "failed",
		},
	] as Schedule[];
	state.connectors = [];
	state.bindings = [first];
	try {
		const view = show("zh-CN");
		expect(screen.getByText("每天 09:00，助理检查笔记的新记录")).toBeVisible();
		expect(screen.getByText(/上次计划运行失败.*仍有历史记录待补/)).toBeVisible();
		expect(screen.getByText("同名未绑定的委托")).toBeVisible();
		expect(screen.queryByText("原始委托原文")).toBeNull();
		state.bindings = [
			first,
			{ ...first, name: "日历", connectionId: "calendar", connectorId: "custom:calendar", pollFailed: true },
		];
		view.rerender(watchList("zh-CN"));
		expect(screen.getByText(/日历 · 上次收录检查失败/)).toBeVisible();
		for (const change of [{ scheduleId: "other" }, { scheduleVersion: 1 }, { goalId: "other" }]) {
			state.bindings = [{ ...first, ...change }];
			view.rerender(watchList("zh-CN"));
			expect(screen.queryByText(/助理检查/)).toBeNull();
			expect(screen.getByText("原始委托原文")).toBeVisible();
		}
	} finally {
		state.goals = [];
		state.plans = [];
		state.bindings = [];
	}
});

test("paused goals keep their latest facts without repeating a heading or empty import panel", () => {
	state.goals = [{ id: "paused", state: "paused", title: "关注会议", progress: "地点已确认" }] as Goal[];
	state.plans = [];
	state.connectors = [];
	show("zh-CN");
	expect(screen.getByRole("button", { name: /关注会议.*已暂停.*地点已确认/ })).toBeVisible();
	expect(screen.queryByRole("heading", { name: "跟进中" })).toBeNull();
	expect(screen.queryByRole("heading", { name: /自动整理/ })).toBeNull();
	expect(screen.getByRole("button", { name: "管理连接器" })).toHaveTextContent("管理连接器");
	state.goals = [];
});

function ReturnFixture({ kind }: { kind: "goal" | "schedule" }) {
	const links = useProductLinks("/tasks", undefined, () => "/ai", null);
	return (
		<ProductLinkContext value={links}>
			<WatchesTab onManage={vi.fn()} onOpenItem={vi.fn()} />
			<WatchSource origin={{ kind: "schedule", id: "outer" }}>
				<WatchSource origin={{ kind, id: "source" }}>
					<MessageContent body="[Chat evidence](https://yonderbot.net/open/chat/cnv_1/msg_1)" enableReferences />
				</WatchSource>
			</WatchSource>
		</ProductLinkContext>
	);
}

test.each(["goal", "schedule"] as const)("chat Back restores the originating %s only once", async (kind) => {
	state.open.mockClear();
	state.goals = [{ id: "source", title: "Goal", state: "active" }] as Goal[];
	state.plans = [{ id: "source", title: "Schedule", status: "active", kind: "daily", at: "08:00" }] as Schedule[];
	const router = createMemoryRouter(
		[
			{ path: "/tasks", element: <ReturnFixture kind={kind} /> },
			{ path: "/ai", element: <div>Chat</div> },
		],
		{ initialEntries: [{ pathname: "/tasks", state: { sourceWatch: { kind: "schedule", id: "outer" } } }] },
	);
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<RouterProvider router={router} />
		</I18nextProvider>,
	);
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Chat evidence" }));
	});
	expect(router.state.location).toMatchObject({
		pathname: "/ai",
		state: { fromTimeline: true, statusMessageId: "msg_1" },
	});
	await act(() => router.navigate(-1));
	expect(router.state.location).toMatchObject({ pathname: "/tasks", state: { sourceWatch: { kind, id: "source" } } });
	expect(state.open).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ key: kind === "goal" ? "status-goal:source" : "schedule:source" }),
	);
	state.goals = [];
	state.plans = [];
});

test("meeting watches and schedules use the same line calendar icon in the list and detail", () => {
	state.open.mockClear();
	state.goals = [{ id: "g", title: "会面安排", state: "active" }] as Goal[];
	state.plans = [{ id: "p", title: "跟进会面地点", status: "active", kind: "daily", at: "10:00" }] as Schedule[];
	state.connectors = [];
	const { container } = show("zh-CN");
	expect(container.querySelectorAll("img[data-task-icon=calendar][data-task-style=line]")).toHaveLength(2);
	for (const title of ["会面安排", "跟进会面地点"]) {
		fireEvent.click(screen.getByText(title));
		expect(state.open).toHaveBeenLastCalledWith(
			expect.objectContaining({
				icon: expect.objectContaining({ props: expect.objectContaining({ title, variant: "line" }) }),
			}),
		);
	}
	state.goals = [];
	state.plans = [];
});

test.each(["goal", "schedule"] as const)(
	"deleting a %s focuses the remaining watch without scrolling",
	async (kind) => {
		state.goals = [{ id: "g", title: "Goal", state: "active" }] as Goal[];
		state.plans = [{ id: "p", title: "Plan", status: "active", kind: "daily", at: "10:00" }] as Schedule[];
		const { rerender } = show("en");
		const goal = screen.getByRole("button", { name: /Goal/ });
		const plan = screen.getByRole("button", { name: /Plan/ });
		const [target, remaining] = kind === "goal" ? [goal, plan] : [plan, goal];
		const focus = vi.spyOn(remaining, "focus");
		target.focus();
		fireEvent.click(target);
		state.goals = kind === "goal" ? [] : state.goals;
		state.plans = kind === "schedule" ? [] : state.plans;
		state.open.mock.lastCall?.[0].content.props.onDeleted();
		rerender(
			<I18nextProvider i18n={createI18n("en")}>
				<WatchesTab onManage={vi.fn()} onOpenItem={vi.fn()} />
			</I18nextProvider>,
		);
		await new Promise<number>(requestAnimationFrame);
		expect(remaining).toHaveFocus();
		expect(focus).toHaveBeenCalledWith({ preventScroll: true });
		state.goals = [];
		state.plans = [];
	},
);

test.each([false, true])("last watch deletion respects moved focus (%s)", async (moved) => {
	state.goals = [{ id: "g", title: "Goal", state: "active" }] as Goal[];
	state.plans = [];
	const { rerender } = show("en");
	fireEvent.click(screen.getByText("Goal"));
	state.goals = [];
	rerender(watchList("en"));
	state.open.mock.lastCall?.[0].content.props.onDeleted();
	const manage = screen.getByRole("button", { name: "Manage connectors" });
	const focus = vi.spyOn(manage, "focus");
	if (moved) manage.focus();
	await new Promise<number>(requestAnimationFrame);
	expect(manage).toHaveFocus();
	expect(focus).toHaveBeenCalledOnce();
	if (!moved) expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

test("a late deletion cannot focus the replacement page", async () => {
	state.goals = [{ id: "g", title: "Goal", state: "active" }] as Goal[];
	state.plans = [];
	const { unmount } = show("en");
	fireEvent.click(screen.getByText("Goal"));
	state.open.mock.lastCall?.[0].content.props.onDeleted();
	unmount();
	state.goals = [];
	show("en");
	await new Promise<number>(requestAnimationFrame);
	expect(document.body).toHaveFocus();
});

test.each([
	["watches", 403, "goal"],
	["tracked", 401, "goal"],
	["schedules", 404, "schedule"],
] as const)(
	"%s denial hides stale watch data and prevents restoration until retry succeeds",
	(source, status, kind) => {
		state.open.mockClear();
		state.goals = [{ id: "g", title: "Old goal", progress: "Old progress", state: "active" }] as Goal[];
		state.plans = [{ id: "p", title: "Old plan", status: "active", kind: "daily", at: "10:00" }] as Schedule[];
		state.connectors = [connector()];
		state.tracked.data = { items: state.goals };
		state.schedules.data = { items: state.plans };
		const view = (restore = false) => (
			<ProductLinkContext
				value={{
					resolve: () => null,
					open: vi.fn(),
					restoreWatch: restore ? { kind, id: kind === "goal" ? "g" : "p" } : undefined,
				}}
			>
				{watchList("en")}
			</ProductLinkContext>
		);
		const { rerender } = render(view());
		const hidden = kind === "goal" ? /Old goal|Old progress/ : /Old plan/;
		expect(screen.getAllByText(hidden).length).toBeGreaterThan(0);
		const query = state[source];
		query.refetch.mockClear();
		query.error = new ApiError({ status, code: "forbidden", message: "Forbidden" });
		rerender(view(true));
		expect(screen.queryAllByText(hidden)).toHaveLength(0);
		if (source === "watches") {
			expect(screen.queryByText("Old plan")).toBeNull();
			expect(screen.queryByText(/No changes/)).toBeNull();
		}
		fireEvent.click(within(screen.getByRole("alert")).getByRole("button"));
		expect(query.refetch).toHaveBeenCalledOnce();
		query.error = new ApiError({ status: 500, code: "internal", message: "Unavailable" });
		state.tracked.data = undefined;
		state.schedules.data = undefined;
		rerender(view(true));
		expect(screen.queryAllByText(hidden)).toHaveLength(0);
		expect(state.open).not.toHaveBeenCalled();
		query.error = null;
		rerender(view(true));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(state.open).toHaveBeenCalledOnce();
		state.goals = [];
		state.plans = [];
		state.connectors = [];
	},
);

test("a transient server error alone keeps the cached list available", () => {
	state.goals = [{ id: "g", title: "Cached goal", state: "active" }] as Goal[];
	state.watches.error = new ApiError({ status: 500, code: "internal", message: "Unavailable" });
	show("en");
	expect(screen.getByText("Cached goal")).toBeVisible();
	expect(screen.queryByRole("alert")).toBeNull();
	state.goals = [];
	state.watches.error = null;
});

test("a paused import with an empty enqueue keeps its check time without claiming new items or device presence", () => {
	state.connectors = [connector({ status: "paused", lastCheckOutcome: "enqueued", lastCheckCount: 0 })];
	show("zh-CN");
	expect(screen.getByRole("button", { name: /Apple 备忘录.*已暂停.*MacBook Pro.*最近检查 20分钟前/ })).toBeVisible();
	expect(screen.queryByText(/设备在线|发现新内容|没有新变化/)).toBeNull();
});

test("a custom source keeps its registered brand and shows a missed first report without fabricating a check", () => {
	state.connectors = [
		connector({
			connectorId: "custom:project",
			brand: "apple-notes",
			name: "项目笔记",
			status: "paused",
			lastCheckedAt: null,
			lastCheckOutcome: "error",
		}),
	];
	show("zh-CN");
	const row = screen.getByRole("button", { name: /项目笔记/ });
	expect(row.querySelector("img")).toHaveAttribute("src", expect.stringContaining("apple-notes.png"));
	expect(row).toHaveTextContent("检查失败");
	expect(row).not.toHaveTextContent("最近检查");
});
