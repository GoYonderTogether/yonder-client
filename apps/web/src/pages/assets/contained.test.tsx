// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { AssetsPage } from "./assets-page.tsx";

HTMLDialogElement.prototype.showModal ??= function () {
	this.open = true;
};

const state = vi.hoisted(() => ({ readOnly: false, save: vi.fn() }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useSessionStore: (select: (s: { status: string }) => unknown) => select({ status: "signed-in" }),
	useMe: () => ({ data: { member: { id: "owner" }, bot: { id: "bot" }, signInMethods: [] } }),
	useSkills: () => ({ data: { items: [] } }),
	useConnectors: () => ({ data: { items: [] } }),
	useDevices: () => ({
		data: {
			items: [
				{ id: "mac", platform: "macos", name: "Mac" },
				{ id: "phone", platform: "ios", name: "iPhone" },
			],
		},
	}),
	useConversations: () => ({ data: { items: [{ id: "main", isPrimary: true }] } }),
	updateChatCache: state.save,
	useApi: () => ({
		memoryCoverage: async () => ({
			readOnly: state.readOnly,
			photoMonths: [],
			calendarMonths: [],
			months: [{ month: "2025-10", kind: "photo", count: 7, deviceId: "phone" }],
			undated: [{ kind: "doc", count: 4, deviceId: "mac" }],
			inventory: {
				months: [{ month: "2026-01", kind: "ai", count: 53, deviceId: null }],
				undated: [],
				photoMonths: [],
				calendarMonths: [],
				scannedAt: "2026-12-20T00:00:00Z",
				partial: ["AI 对话"],
				unavailable: ["QQ"],
			},
		}),
	}),
}));
vi.mock("./asset-chat.tsx", () => ({
	AssetChat: ({ conversationId, readOnly }: { conversationId: string; readOnly: boolean }) => (
		<div>
			{conversationId}
			{readOnly ? "-preview" : "-chat"}
		</div>
	),
}));
function show(readOnly: boolean) {
	state.readOnly = readOnly;
	state.save.mockReset().mockResolvedValue({ text: "draft" });
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MemoryRouter initialEntries={["/my-assets"]}>
					<AssetsPage />
				</MemoryRouter>
			</I18nextProvider>
		</QueryClientProvider>,
	);
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
test("the local inventory, saved data and device breakdown stay distinct inside the page", async () => {
	show(true);
	expect(await screen.findByRole("button", { name: "已盘点 53 条" })).toBeVisible();
	expect(screen.queryByRole("link")).toBeNull();
	expect(screen.queryByText(/管理资料|配对设备|绑定手机号|明日跟进|接入资料/)).toBeNull();
	click("查看盘点范围");
	expect(screen.getByText(/AI 对话仅盘点了部分/)).toBeVisible();
	expect(screen.getByText(/QQ/)).toBeVisible();
	click("查看 Yonder 已收录的资料");
	expect(screen.getByRole("button", { name: "已收录 11 条" })).toBeVisible();
	click(/iPhone/);
	const panel = within(screen.getByRole("dialog"));
	expect(panel.getByText("照片 7 张")).toBeVisible();
	fireEvent.change(panel.getByLabelText("切换设备"), { target: { value: "mac" } });
	expect(panel.queryByText("照片 7 张")).toBeNull();
	expect(panel.getByText("工作文件 4 份")).toBeVisible();
	click("关闭");
	click("Yonder · 返回总览");
	expect(screen.getByRole("button", { name: "已盘点 53 条" })).toBeVisible();
	click("查看主聊");
	expect(await screen.findByText("main-preview")).toBeVisible();
	expect(state.save).not.toHaveBeenCalled();
});
test("access prompts use the original conversation without opening a client route", async () => {
	show(false);
	fireEvent.click(await screen.findByRole("button", { name: "管理资料" }));
	click("请 Yonder 帮我接入资料");
	expect(await screen.findByText("main-chat")).toBeVisible();
	expect(state.save).toHaveBeenCalledTimes(1);
	expect(state.save.mock.calls[0]?.[1](undefined).text).toContain("等我确认");
	expect(screen.queryByRole("link")).toBeNull();
});
