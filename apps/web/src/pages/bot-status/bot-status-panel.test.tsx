// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { BotStatusEntry, BotStatusHistory, ItemSummary } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { assert, expect, test, vi } from "vitest";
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

test("only the exact pending task moves out of recent activity, preserving all three detail routes", () => {
	show({
		items: [task, { ...task, id: "done", state: "completed", result: "整理了 6 张" }],
		pending: [{ ...event, kind: "question", id: "done", messageId: "question", title: "要不要继续？" }],
		activity: [{ ...event, id: task.id, kind: "reply", labels: ["读取相册"], messageId: "reply" }],
	});
	expect(screen.getAllByText(task.title)).toHaveLength(2);
	fireEvent.click(screen.getByRole("button", { name: /读取相册/ }));
	expect(navigate).toHaveBeenCalledWith(
		"/messages/thread",
		expect.objectContaining({ state: { statusMessageId: "reply" } }),
	);
	fireEvent.click(screen.getByRole("button", { name: /整理了 6 张/ }));
	expect(navigate).toHaveBeenLastCalledWith("/tasks/done", expect.anything());
	const summary = screen.getByText("待办 · 2");
	const pending = summary.closest("details");
	assert(pending);
	expect(pending.open).toBe(false);
	expect(summary).toAppearBefore(screen.getByText("整理了 6 张"));
	fireEvent.click(summary);
	fireEvent.click(within(pending).getByText(task.title));
	expect(navigate).toHaveBeenLastCalledWith("/tasks/waiting", expect.anything());
});

test("background rows fold by day and only rows with a destination are buttons", () => {
	const yesterday = new Date(now);
	yesterday.setDate(now.getDate() - 1);
	const row: BotStatusEntry = { ...event, id: "one", kind: "background", title: "compact", state: "completed" };
	show({
		items: [],
		pending: [],
		activity: [
			{ ...row, detail: "已整理 3 条" },
			{
				...row,
				id: "two",
				title: "tidy",
				memoryChanges: [{ path: "index.md", title: "目录", version: 2, previousVersion: 1 }],
			},
			{ ...row, id: "three", title: "digest", messageId: "digest", at: yesterday.toISOString() },
		],
	});
	expect(screen.queryByText(/^待办/)).toBeNull();
	expect(screen.queryByText("摘要")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /后台整理 · 2 次/ }));
	expect(screen.getByText("已整理 3 条").closest("button")).toBeNull();
	expect(screen.queryByText("简报")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /夜间整理/ }));
	expect(push).toHaveBeenCalledWith(expect.objectContaining({ key: "memory-change:two" }));
	fireEvent.click(screen.getByRole("button", { name: /后台整理 · 1 次/ }));
	fireEvent.click(screen.getByRole("button", { name: /简报/ }));
	expect(navigate).toHaveBeenLastCalledWith(
		"/messages/thread",
		expect.objectContaining({ state: { statusMessageId: "digest" } }),
	);
});
