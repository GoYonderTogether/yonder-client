// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { ConnectorWatchItem, Schedule } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { upcomingPlans } from "./memory/upcoming-plans.tsx";
import { WatchesTab } from "./watches-tab.tsx";

const state = vi.hoisted(() => ({ connectors: [] as ConnectorWatchItem[] | undefined, plans: [] as Schedule[] }));

vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useSchedules: () => ({}),
	useWatches: () => ({
		data: { connectors: state.connectors, schedules: state.plans, goals: [] },
		isLoading: false,
		isError: false,
		refetch: async () => {},
	}),
}));

vi.mock("@yonder/ui-shell", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-shell")>()),
	useSidePanel: () => ({ open: vi.fn(), push: vi.fn(), back: vi.fn(), close: vi.fn() }),
}));

function show(locale: "en" | "zh-CN", onOpenItem = vi.fn()) {
	return render(
		<I18nextProvider i18n={createI18n(locale)}>
			<WatchesTab onManage={vi.fn()} onOpenItem={onOpenItem} />
		</I18nextProvider>,
	);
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
	expect(screen.getByText(/No changes · 20 minutes ago/)).toBeVisible();
	// A quiet watch never raises a dot (SPEC §3.2).
	expect(screen.queryByText("1")).toBeNull();
});

test("a connector on another device names it, so the phone does not read it as its own fault", () => {
	state.connectors = [connector({ online: false, status: "paused" })];
	show("en");
	expect(screen.getByText(/Device offline · MacBook Pro/)).toBeVisible();
});

test("a probe may discover new items but cannot claim they were imported", () => {
	state.connectors = [connector({ lastCheckOutcome: "enqueued", lastCheckCount: 3, status: "syncing" })];
	show("zh-CN");
	expect(screen.getByText(/发现新内容 · 20分钟前/)).toBeVisible();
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
	show("en");
	expect(screen.getByText("Nothing being watched yet")).toBeVisible();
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
	expect(screen.getByText(/已暂停 · MacBook Pro/)).toBeVisible();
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
	expect(screen.getByText("Nothing being watched yet")).toBeVisible();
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
	expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["计划与提醒", "自动整理管理"]);
	expect(screen.getByText("已暂停 · 每天 12:00")).toBeVisible();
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
	expect(screen.getByText(`${i18n.t("tasks.paused")} · 每天 12:00`)).toBeVisible();
	expect(screen.getByText(`${i18n.t("tasks.resultMissed")} · 每天 15:00`)).toBeVisible();
	expect(screen.queryByText("已结束计划")).toBeNull();
	expect(screen.queryByText("已归档计划")).toBeNull();

	expect(upcomingPlans(state.plans, now)).toEqual([
		{ id: "sooner", title: "未来较早", at: new Date("2040-12-01T00:00:00.000Z") },
		{ id: "later", title: "未来较晚", at: new Date("2040-12-02T00:00:00.000Z") },
	]);
});
