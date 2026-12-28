// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ConnectorInstance } from "@yonder/protocol";
import { keys } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { CustomConnectorPanel } from "./custom-connector-panel.tsx";

const api = vi.hoisted(() => ({ customConnectorDetails: vi.fn(), deleteConnector: vi.fn(), connectors: vi.fn() }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useApi: () => api,
	useConnectorActions: () => ({}),
	useDevices: () => ({ isSuccess: true, data: { items: [{ id: "mac", status: "online" }] } }),
	useWatches: () => ({
		isSuccess: true,
		data: { connectors: [{ connectorId: "custom:project", deviceId: "other", sessionId: "other-import" }] },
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
function show() {
	const client = new QueryClient();
	const close = vi.fn();
	const refresh = vi.spyOn(client, "invalidateQueries");
	render(
		<QueryClientProvider client={client}>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MemoryRouter>
					<CustomConnectorPanel item={item} onClose={close} />
				</MemoryRouter>
			</I18nextProvider>
		</QueryClientProvider>,
	);
	return { close, refresh };
}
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
