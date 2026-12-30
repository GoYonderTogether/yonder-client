// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ConnectorInstance } from "@yonder/protocol";
import { keys } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { CustomConnectorPanel } from "./custom-connector-panel.tsx";

const api = vi.hoisted(() => ({
	customConnectorDetails: vi.fn(),
	deleteConnector: vi.fn(),
	connectors: vi.fn(),
	watches: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useApi: () => api,
	useConnectorActions: () => ({}),
	useDevices: () => ({ isSuccess: true, data: { items: [{ id: "mac", status: "online" }] } }),
	useWatches: () => ({
		isSuccess: true,
		data: {
			connectors: [{ connectorId: "custom:project", deviceId: "other", sessionId: "other-import" }],
			...api.watches(),
		},
	}),
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<typeof import("@yonder/ui-shell")>()),
	useShellChrome: () => ({ mode: "wide" }),
}));
const item: ConnectorInstance = {
	name: "项目笔记",
	id: "grant",
	connectorId: "custom:project",
	deviceId: "mac",
	deviceName: "Mac",
	status: "offline",
	revision: 2,
	scope: "device",
	capabilities: { terminal: false, browser: false, desktop: false, fileTools: false },
	currentDevice: false,
	createdAt: "2026-12-23T00:00:00Z",
};
beforeEach(() => {
	vi.resetAllMocks();
	api.customConnectorDetails.mockResolvedValue({
		manifest: {
			name: item.name,
			allowWake: true,
			poll: { everySeconds: 900, tool: "notes", reason: "跟进笔记" },
			tools: [{ name: "notes", mode: "query" }],
			events: { note: { level: 1, weight: 2, visibility: "private", timeline: "review" } },
		},
	});
});
function Destination() {
	const location = useLocation();
	return <output data-testid="destination">{JSON.stringify([location.pathname, location.state])}</output>;
}
function show() {
	const client = new QueryClient();
	const close = vi.fn();
	const refresh = vi.spyOn(client, "invalidateQueries");
	render(
		<QueryClientProvider client={client}>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MemoryRouter>
					<CustomConnectorPanel item={item} onClose={close} />
					<Destination />
				</MemoryRouter>
			</I18nextProvider>
		</QueryClientProvider>,
	);
	return { close, refresh };
}
test.each([
	[["query"], "仅查询，未自动收录"],
	[["act"], "按需使用，未自动收录"],
	[["query", "act"], "按需使用，未自动收录"],
	[[], "未设置自动检查"],
] as const)("non-polling custom details with %j only show a query row for query access", async (modes, expected) => {
	api.customConnectorDetails.mockResolvedValueOnce({
		manifest: {
			name: item.name,
			tools: modes.map((mode) => ({ name: mode, mode })),
			events: { update: { level: 1, weight: 2, visibility: "private", timeline: "review" } },
		},
	});
	show();
	expect(await screen.findByText(expected)).toBeVisible();
	expect(Boolean(screen.queryByText("最近查询"))).toBe(modes.some((mode) => mode === "query"));
	expect(Boolean(screen.queryByText("已授权工具"))).toBe(modes.length > 0);
	expect(screen.getByText("事件规则")).toBeVisible();
});

test("failed details can retry and a missing device grant is not an offline device or another device's history", async () => {
	api.customConnectorDetails.mockRejectedValueOnce(new Error("timeout"));
	show();
	fireEvent.click(await screen.findByRole("button", { name: "重试" }));
	expect(await screen.findByText(/Mac · 未就绪/)).toBeVisible();
	expect(screen.getByText("尚无检查结果")).toBeVisible();
	expect(screen.getByText("尚无查询记录")).toBeVisible();
	expect(screen.queryByText("整理记录")).toBeNull();
	expect(screen.getByText(/没有符合提醒条件的事件/)).toBeVisible();
});
test.each([{}, { revision: 1 }, { deviceId: "other" }, { connectorId: "custom:other" }, { connectionId: "other" }])(
	"collection and Bot checks are separate and belong to the current installation (%o)",
	async (changes) => {
		api.watches.mockReturnValue({
			schedules: [
				{
					id: "plan",
					version: 3,
					kind: "daily",
					action: "task",
					instruction: "Check changes",
					at: "09:00",
					goalId: null,
					status: "active",
				},
			],
			recordBindings: [
				{
					scheduleId: "plan",
					scheduleVersion: 3,
					goalId: null,
					connectorId: item.connectorId,
					connectionId: item.id,
					deviceId: item.deviceId,
					revision: item.revision,
					name: item.name,
					baselineReady: true,
					...changes,
				},
			],
		});
		api.customConnectorDetails.mockResolvedValueOnce({
			manifest: {
				name: item.name,
				allowWake: false,
				poll: { everySeconds: 60, tool: "notes", reason: "设备检查原因" },
				tools: [],
				events: {},
			},
		});
		const { close } = show();
		const reason = await screen.findByText("设备检查原因");
		if (Object.keys(changes).length) {
			expect(screen.queryByText(/Bot 检查项目笔记/)).toBeNull();
			expect(reason).toBeVisible();
			return;
		}
		expect(screen.getByText("每分钟检查并收录新记录")).toBeVisible();
		expect(screen.getByText("每天 09:00，Bot 检查项目笔记的新记录")).toBeVisible();
		expect(screen.queryByText("查看提醒依据")).toBeNull();
		expect(screen.getByText("查看计划委托")).toBeVisible();
		expect(reason).not.toBeVisible();
		fireEvent.click(screen.getByText("检查记录、工具与事件规则"));
		expect(reason).toBeVisible();
		fireEvent.click(screen.getByText("查看计划委托"));
		expect(close).toHaveBeenCalledOnce();
		expect(JSON.parse(screen.getByTestId("destination").textContent ?? "")).toEqual([
			"/tasks",
			{ sourceWatch: { kind: "schedule", id: "plan" } },
		]);
	},
);
test("disconnect requires confirmation, checks a lost response and retries the read alone", async () => {
	api.deleteConnector.mockRejectedValueOnce(new Error("timeout"));
	api.connectors.mockResolvedValueOnce({ items: [], snapshotUnavailable: true }).mockResolvedValueOnce({ items: [] });
	const { close, refresh } = show();
	await screen.findByText("尚无检查结果");
	fireEvent.click(screen.getByRole("button", { name: "断开连接" }));
	const confirm = within(screen.getByRole("dialog", { name: "断开连接" }));
	expect(api.deleteConnector).not.toHaveBeenCalled();
	fireEvent.click(confirm.getByRole("button", { name: "断开连接" }));
	const retry = await confirm.findByRole("button", { name: "重试" });
	expect(close).not.toHaveBeenCalled();
	expect(refresh).not.toHaveBeenCalled();
	fireEvent.click(retry);
	await waitFor(() => expect(close).toHaveBeenCalledOnce());
	expect(api.deleteConnector).toHaveBeenCalledExactlyOnceWith(item.id);
	expect(refresh).toHaveBeenCalledWith({ queryKey: keys.watches() });
	expect(refresh).toHaveBeenCalledWith({ queryKey: keys.connectors.list() });
});

test("a previously approved full record never qualifies for immediate reminders", async () => {
	api.customConnectorDetails.mockResolvedValueOnce({
		manifest: {
			name: item.name,
			allowWake: true,
			poll: { everySeconds: 60, tool: "notes", reason: "同步笔记" },
			tools: [{ name: "notes", mode: "query" }],
			events: {
				note: { level: 1, weight: 3, visibility: "private", recordFormat: "text", reason: "一条完整的记录" },
			},
		},
	});
	show();
	expect(await screen.findByText(/没有符合提醒条件的事件/)).toBeVisible();
	expect(screen.queryByText(/一条完整的记录」可交由/)).toBeNull();
});

test.each([
	[{}, "尚未确认来源同步时间", "历史进度未知"],
	[{ sourceSyncedAt: "2026-12-25T07:26:00Z", historyPending: true }, "来源上次同步成功", "仍有历史记录待补"],
	[
		{ sourceSyncedAt: "2026-12-25T07:26:00Z", sourceFailedAt: "2026-12-25T07:26:00Z", historyPending: true },
		"来源同步未完成",
		"仍有历史记录待补",
	],
	[
		{ sourceSyncedAt: "2026-12-25T07:26:00Z", sourceFailedAt: "2026-12-25T07:21:00Z", historyPending: false },
		"来源上次同步成功",
		"本次检查未发现待补历史",
	],
] as const)("distinguishes device polling, source sync and backfill in %o", async (progress, source, history) => {
	api.customConnectorDetails.mockResolvedValueOnce({
		manifest: {
			name: item.name,
			poll: { everySeconds: 60, tool: "notes", reason: "同步笔记" },
			tools: [{ name: "notes", mode: "query" }],
			events: { note: { level: 0, weight: 0, visibility: "private", recordFormat: "text", reason: "完整的记录" } },
		},
		pollAt: "2026-12-25T07:45:00Z",
		pollFailed: false,
		pollCount: 0,
		...progress,
	});
	show();
	expect(await screen.findByText(/本轮未收到记录/)).toBeVisible();
	expect(screen.getByText(source, { exact: false })).toBeVisible();
	expect(screen.getByText(history, { exact: false })).toBeVisible();
	expect(screen.queryByText(/没有新变化/)).toBeNull();
	expect(screen.getByText("每分钟检查一次")).toBeVisible();
});
