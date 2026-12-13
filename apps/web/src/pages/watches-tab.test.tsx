// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { ConnectorWatchItem } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { WatchesTab } from "./watches-tab.tsx";

const state = vi.hoisted(() => ({ connectors: [] as ConnectorWatchItem[] | undefined }));

vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useSchedules: () => ({}),
	useWatches: () => ({
		data: { connectors: state.connectors, schedules: [], goals: [] },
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
			<WatchesTab onOpenItem={onOpenItem} />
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
	expect(screen.getByRole("heading", { name: "Connectors" })).toBeVisible();
	expect(screen.getByText(/No new content on the last check/)).toBeVisible();
	// A quiet watch never raises a dot (SPEC §3.2).
	expect(screen.queryByText("1")).toBeNull();
});

test("a connector on another device names it, so the phone does not read it as its own fault", () => {
	state.connectors = [connector({ online: false, status: "paused" })];
	show("en");
	expect(screen.getByText(/MacBook Pro · offline, checks resume on reconnect/)).toBeVisible();
});

test("a check that imported something says how many", () => {
	state.connectors = [connector({ lastCheckOutcome: "enqueued", lastCheckCount: 3, status: "syncing" })];
	show("zh-CN");
	expect(screen.getByText(/正在整理新增内容/)).toBeVisible();
});

test("an account with nothing watched says so", () => {
	state.connectors = [];
	show("en");
	expect(screen.getByText("Nothing being watched yet")).toBeVisible();
});

test("connector history opens the given session, distinct devices survive duplicate grants", () => {
	const open = vi.fn();
	state.connectors = [
		connector({ name: "Apple" }),
		connector({ name: "Apple" }),
		connector({ deviceId: "dev_2", deviceName: "iPhone", sessionId: null, lastCheckedAt: null }),
		connector({ connectorId: "apple-calendar", name: "Apple", sessionId: null, status: "idle" }),
	];
	show("zh-CN", open);
	expect(screen.getAllByText("Apple 备忘录")).toHaveLength(2);
	expect(screen.getByText("Apple 日历")).toBeVisible();
	expect(screen.getByText("iPhone · 暂无检查记录")).toBeVisible();
	expect(screen.getByText(/MacBook Pro · 还没开始第一次同步/)).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: /Apple 备忘录.*MacBook Pro/ }));
	expect(open).toHaveBeenCalledWith("cnv_1");
	expect(screen.getAllByRole("button")).toHaveLength(1);
});

test("an errored check never claims it found no new content", () => {
	state.connectors = [connector({ lastCheckOutcome: "error", sessionId: null })];
	show("en");
	expect(screen.getByText(/Last check failed/)).toBeVisible();
	expect(screen.queryByText(/No new content/)).toBeNull();
	expect(screen.queryByRole("button")).toBeNull();
});

test("a response without connectors still renders the empty watch list", () => {
	state.connectors = undefined;
	show("en");
	expect(screen.getByText("Nothing being watched yet")).toBeVisible();
});
