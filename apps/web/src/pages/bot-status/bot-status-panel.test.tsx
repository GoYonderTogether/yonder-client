// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { BotStatusEntry, BotStatusHistory, ItemSummary } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { BotStatusPanel } from "./bot-status-panel.tsx";

const { navigate, push, status } = vi.hoisted(() => ({ navigate: vi.fn(), push: vi.fn(), status: vi.fn() }));

vi.mock("react-router", async (original) => ({
	...(await original<typeof import("react-router")>()),
	useNavigate: () => navigate,
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<typeof import("@yonder/ui-shell")>()),
	useSidePanel: () => ({ push }),
	useShellChrome: () => ({ mode: "wide", desktop: true }),
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useBotStatus: status,
	useGoals: () => ({}),
	useItems: () => ({}),
	useMessages: () => ({}),
	useSchedules: () => ({}),
}));

function show(data: BotStatusHistory) {
	status.mockReturnValue({ isSuccess: true, data });
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BotStatusPanel
				bot={{ kind: "bot", memberId: "bot", handle: "bot", displayName: "Yonder", avatarUrl: null }}
				owner
				defaultBot={undefined}
				conversation={undefined}
				contacts={[]}
				onOpenIdentity={vi.fn()}
			/>
		</I18nextProvider>,
	);
}

const now = new Date();
const at = now.toISOString();
const event = { botId: "bot", conversationId: "thread", at };
const task: ItemSummary = {
	id: "waiting",
	title: "整理相册",
	source: "subtask",
	state: "waiting_user",
	botMemberId: "bot",
	conversationId: "thread",
	startedAt: at,
	endedAt: at,
	result: null,
	failureReason: null,
};

test("activity excludes running tasks but preserves pending questions, decisions, replies and results", () => {
	show({
		items: [
			{ ...task, id: "active", state: "running", title: "核对行程", endedAt: null },
			task,
			{ ...task, id: "done", state: "completed", result: "整理了 6 张" },
		],
		pending: [{ ...event, kind: "question", id: "done", messageId: "question", title: "要不要继续？" }],
		activity: [{ ...event, id: task.id, kind: "reply", labels: ["读取相册"], messageId: "reply" }],
	});
	expect(screen.queryByText("核对行程")).toBeNull();
	expect(screen.getByRole("button", { name: /要不要继续/ })).toBeVisible();
	expect(screen.getAllByText(task.title)).toHaveLength(2);
	fireEvent.click(screen.getByRole("button", { name: /读取相册/ }));
	expect(navigate).toHaveBeenCalledWith(
		"/messages/thread",
		expect.objectContaining({ state: { statusMessageId: "reply" } }),
	);
	fireEvent.click(screen.getByRole("button", { name: /整理了 6 张/ }));
	expect(navigate).toHaveBeenLastCalledWith("/tasks/done", expect.anything());
	expect(screen.queryByText(/待办 ·/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /整理相册.*等你确认/ }));
	expect(navigate).toHaveBeenLastCalledWith("/tasks/waiting", expect.anything());
});

test("only material changes surface, once per day with every version available", () => {
	const row: BotStatusEntry = { ...event, id: "one", kind: "background", title: "checkpoint", state: "completed" };
	const change = { path: "visit.md", title: "行程偏好", version: 2, previousVersion: 1 };
	const yesterday = new Date(now);
	yesterday.setDate(now.getDate() - 1);
	show({
		items: [
			{ ...task, id: "tmp", state: "cancelled", title: "临时下载" },
			{ ...task, id: "empty", state: "completed", title: "空白检查" },
		],
		pending: [],
		activity: [
			row,
			{ ...row, id: "next", memoryChanges: [change] },
			{ ...row, id: "older", memoryChanges: [{ ...change, version: 1, previousVersion: 0 }] },
			{ ...row, id: "prior", at: yesterday.toISOString(), memoryChanges: [{ ...change, title: "家庭相册" }] },
		],
	});
	expect(screen.queryByText(/临时下载|空白检查|后台整理|更早的记录/)).toBeNull();
	expect(screen.getByText("行程偏好")).toBeVisible();
	expect(screen.getByText("家庭相册")).toBeVisible();
	expect(screen.getByText("昨天")).toBeVisible();
	fireEvent.click(screen.getByText("行程偏好"));
	const detail = push.mock.lastCall?.[0];
	expect(detail.key).toBe("memory-change:next");
	expect(detail.content.props.changes).toEqual([{ ...change, previousVersion: 0 }]);
});
