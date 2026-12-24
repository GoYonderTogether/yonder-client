// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { BotStatusEntry, BotStatusHistory, Conversation, ItemSummary } from "@yonder/protocol";
import { ApiError } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { ActivityDetail } from "./activity-detail.tsx";
import { BotStatusPanel } from "./bot-status-panel.tsx";

const { navigate, push, status, close, item, shell } = vi.hoisted(() => ({
	navigate: vi.fn(),
	push: vi.fn(),
	status: vi.fn(),
	close: vi.fn(),
	item: vi.fn((): object => ({})),
	shell: vi.fn(() => ({ mode: "wide", desktop: true })),
}));

vi.mock("react-router", async (original) => ({
	...(await original<typeof import("react-router")>()),
	useNavigate: () => navigate,
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<typeof import("@yonder/ui-shell")>()),
	useSidePanel: () => ({ push, close }),
	useShellChrome: shell,
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useBotStatus: status,
	useGoals: () => ({}),
	useItems: () => ({}),
	useItem: item,
	useMessages: () => ({}),
	useSchedules: () => ({}),
}));

function show(data: BotStatusHistory, conversation?: Conversation) {
	status.mockReturnValue({ isSuccess: true, data });
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BotStatusPanel
				bot={{ kind: "bot", memberId: "bot", handle: "bot", displayName: "Yonder", avatarUrl: null }}
				owner
				defaultBot={undefined}
				conversation={conversation}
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

test("activity shows running tasks and preserves pending questions, decisions, replies and results", () => {
	show({
		items: [
			{ ...task, id: "active", state: "running", title: "核对行程", endedAt: null },
			task,
			{ ...task, id: "done", state: "completed", result: "整理了 6 张" },
		],
		pending: [{ ...event, kind: "question", id: "done", messageId: "question", title: "要不要继续？" }],
		activity: [{ ...event, id: task.id, kind: "reply", labels: ["读取相册"], messageId: "reply" }],
	});
	expect(screen.getByRole("button", { name: /核对行程.*进行中/ })).toBeVisible();
	expect(screen.getByRole("button", { name: /要不要继续/ })).toBeVisible();
	expect(screen.getAllByText(task.title)).toHaveLength(2);
	fireEvent.click(screen.getByRole("button", { name: /读取相册/ }));
	expect(navigate).toHaveBeenCalledWith(
		"/messages/thread",
		expect.objectContaining({ state: { statusMessageId: "reply" } }),
	);
	fireEvent.click(screen.getByRole("button", { name: /整理了 6 张/ }));
	expect(push.mock.lastCall?.[0].key).toBe("status-item:done");
	expect(screen.queryByText(/待办 ·/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /整理相册.*等你确认/ }));
	expect(push.mock.lastCall?.[0].key).toBe("status-item:waiting");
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

test("repeated schedule runs for the same target collapse into one latest entry", () => {
	const t1 = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
	const t2 = new Date(now.getTime() - 1 * 60 * 60 * 1000).toISOString();
	const t3 = now.toISOString();
	show({
		items: [],
		pending: [],
		activity: [
			{ ...event, id: "srn-1", kind: "schedule", targetId: "sch-1", title: "跟进会面地点", state: "missed", at: t1 },
			{ ...event, id: "srn-2", kind: "schedule", targetId: "sch-1", title: "跟进会面地点", state: "missed", at: t2 },
			{ ...event, id: "srn-3", kind: "schedule", targetId: "sch-1", title: "跟进会面地点", state: "missed", at: t3 },
		],
	});
	expect(screen.getAllByText("跟进会面地点")).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", { name: /跟进会面地点/ }));
	expect(push).toHaveBeenCalledWith(expect.objectContaining({ key: "status-schedule:sch-1", title: "跟进会面地点" }));
});

test("schedule identity is local to the bot and never inferred from the title", () => {
	const row = { ...event, kind: "schedule" as const, title: "同名计划", state: "reported" };
	show({
		items: [],
		pending: [],
		activity: [
			{ ...row, id: "1", targetId: "one" },
			{ ...row, id: "2", targetId: "one", botId: "other" },
			{ ...row, id: "3", targetId: "two" },
			{ ...row, id: "4" },
			{ ...row, id: "5" },
			{ ...row, id: "6", targetId: "one", at: new Date(0).toISOString(), title: "旧标题" },
		],
	});
	expect(screen.getAllByText("同名计划")).toHaveLength(5);
	expect(screen.queryByText("旧标题")).toBeNull();
});
test("opens recorded activity before navigating to the original conversation", () => {
	navigate.mockClear();
	show({
		items: [{ ...task, id: "detail", title: "整理报告", state: "completed", result: "报告已整理" }],
		pending: [],
		activity: [],
	});
	fireEvent.click(screen.getByRole("button", { name: /报告已整理/ }));
	const page = push.mock.lastCall?.[0];
	expect(page.useComposer).toBe(false);
	expect(navigate).not.toHaveBeenCalled();
	render(<I18nextProvider i18n={createI18n("zh-CN")}>{page.content}</I18nextProvider>);
	expect(screen.getByRole("list", { name: "进展" }).children).toHaveLength(2);
	fireEvent.click(screen.getByRole("button", { name: "查看原对话" }));
	expect(navigate).toHaveBeenCalledWith("/messages/thread");
});

test("only the current bot in its original direct chat can reuse the composer", () => {
	const conversation: Conversation = {
		id: "thread",
		kind: "direct",
		members: [],
		title: null,
		lastMessageAt: null,
		unreadCount: 0,
		pinned: false,
		version: 1,
	};
	show(
		{
			items: [
				task,
				{ ...task, id: "other", title: "另一个助手", botMemberId: "other" },
				{ ...task, id: "group", title: "群聊事项", conversationId: "group" },
			],
			pending: [],
			activity: [],
		},
		conversation,
	);
	for (const title of ["另一个助手", "群聊事项", task.title]) {
		fireEvent.click(screen.getByText(title));
		expect(push.mock.lastCall?.[0].useComposer).toBe(title === task.title);
	}
	const page = push.mock.lastCall?.[0];
	render(<I18nextProvider i18n={createI18n("zh-CN")}>{page.content}</I18nextProvider>);
	const timeline = screen.getByRole("list", { name: "进展" });
	expect(timeline.children).toHaveLength(2);
	expect(timeline.firstChild).toHaveTextContent("任务已发起");
	expect(timeline.lastChild).toHaveTextContent("等你确认");
	expect(timeline).not.toHaveTextContent(task.title);
});

test("live states win over stale history and matching IDs on different bots stay separate", () => {
	show({
		items: [
			{ ...task, state: "paused", title: "核对资料" },
			{ ...task, state: "completed", result: "过期结果" },
			{ ...task, state: "failed", botMemberId: "other", title: "整理文件", failureReason: "run_error" },
			{ ...task, id: "hidden", state: "running", archived: true, title: "已归档" },
			{ ...task, id: "no-end", state: "completed", result: "状态不完整", endedAt: null },
		],
		activity: [],
		pending: [],
	});
	expect(screen.getByRole("button", { name: /核对资料.*已暂停/ })).toBeVisible();
	expect(screen.getByRole("button", { name: /整理文件.*失败/ })).toBeVisible();
	expect(screen.queryByText(/过期结果|状态不完整|已完成|已归档|run_error/)).toBeNull();
});

test("activity rows and detail headings use the same soft icon", () => {
	const item = { ...task, title: "旅行", iconId: "mail" };
	show({
		items: [item],
		pending: [],
		activity: [{ ...event, id: "run", kind: "schedule", title: "日程提醒", targetId: "schedule", state: "running" }],
	});
	for (const [title, icon] of [
		["旅行", "mail"],
		["日程提醒", "calendar"],
	] as const) {
		const button = screen.getByRole("button", { name: new RegExp(title) });
		expect(button.querySelector("img")).toHaveAttribute("data-task-icon", icon);
		expect(button.querySelector("img")).toHaveAttribute("data-task-style", "soft");
		fireEvent.click(button);
		expect(push.mock.lastCall?.[0].icon.props).toMatchObject({ variant: "soft", iconId: icon });
	}
});

test("named links stay readable in activity and on the opened page", () => {
	show({ items: [{ ...task, title: "查看 [会面录音](https://example.com/recording)" }], activity: [], pending: [] });
	expect(screen.queryByText(/https:/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /查看 会面录音/ }));
	expect(push.mock.lastCall?.[0].title).toBe("查看 会面录音");
});

test("activity and the schedule heading share the meeting calendar icon without an explicit hint", () => {
	show({
		items: [],
		pending: [],
		activity: [{ ...event, id: "meeting", kind: "schedule", targetId: "plan", title: "跟进会面地点", state: "missed" }],
	});
	const button = screen.getByRole("button", { name: /跟进会面地点/ });
	expect(button.querySelector("img")).toHaveAttribute("data-task-icon", "calendar");
	fireEvent.click(button);
	expect(push.mock.lastCall?.[0].icon.props.iconId).toBe("calendar");
});

function showActivity() {
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ActivityDetail summary={{ ...task, result: "Old result" }} quote={false} />
		</I18nextProvider>,
	);
}

test.each([false, true])("full task replaces only a mobile activity entry, desktop=%s", (desktop) => {
	shell.mockReturnValueOnce({ desktop, mode: desktop ? "wide" : "mobile" });
	close.mockClear();
	showActivity();
	fireEvent.click(screen.getByRole("button", { name: "Open full task" }));
	expect(close).toHaveBeenCalledTimes(desktop ? 1 : 0);
	if (desktop) expect(navigate).toHaveBeenLastCalledWith("/tasks/waiting");
	else expect(navigate).toHaveBeenLastCalledWith("/tasks/waiting", { replace: true, state: { fromBotActivity: true } });
});

test("a removed activity never falls back to its old summary or cached steps", () => {
	const refetch = vi.fn();
	item.mockReturnValueOnce({
		data: { ...task, result: "Cached result" },
		isError: true,
		error: new ApiError({ status: 404, code: "not_found", message: "missing" }),
		refetch,
	});
	showActivity();
	expect(screen.queryByText(/Old result|Cached result|Open full task/)).toBeNull();
	fireEvent.click(screen.getByRole("button"));
	expect(refetch).toHaveBeenCalledOnce();
});

test("activity shows no flattened report while loading, then one timeline and separate disclosures", () => {
	const completed = { ...task, state: "completed" as const, result: "## Draft\n\n- Outdated row" };
	const activity = (
		<I18nextProvider i18n={createI18n("en")}>
			<ActivityDetail summary={completed} quote />
		</I18nextProvider>
	);
	const view = render(activity);
	expect(screen.queryByText(/Outdated row/)).toBeNull();
	item.mockReturnValueOnce({
		data: { ...completed, instruction: "Collect receipts", result: "## Report\n\n- Latest row", steps: [] },
	});
	view.rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<ActivityDetail summary={completed} quote />
		</I18nextProvider>,
	);
	expect(screen.getByRole("list", { name: "Progress" })).toBeVisible();
	expect(view.container.querySelector("[data-quote-host]")).not.toBeNull();
	expect(screen.queryByText(/Latest row|Outdated row|Collect receipts/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Detailed result" }));
	expect(screen.getByText("Latest row")).toBeVisible();
});
