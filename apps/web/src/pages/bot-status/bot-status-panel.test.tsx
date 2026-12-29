// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { BotStatusEntry, BotStatusHistory, Conversation, ItemSummary } from "@yonder/protocol";
import { ApiError } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { WebChatPopover } from "../../app/web-chat-popover.tsx";
import { ActivityDetail } from "./activity-detail.tsx";
import { BotStatusPanel } from "./bot-status-panel.tsx";
import { ItemGroups } from "./item-groups.tsx";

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
	useLocation: () => ({ key: "opener", pathname: "/ai", search: "?lang=zh", hash: "#anchor", state: null }),
}));
vi.mock("../../app/use-bot-choices.tsx", () => ({
	useBotChoices: () => ({ choices: [{ id: "other", path: "/ai/other-chat" }] }),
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

function show(data: BotStatusHistory, conversation?: Conversation, origin?: "avatar" | "items") {
	status.mockReturnValue({ isSuccess: true, data });
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BotStatusPanel
				compact={origin === "avatar"}
				itemsOnly={origin === "items"}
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

test.each(["avatar", "items"] as const)("%s records where item Back should go", (origin) => {
	show({ items: [task], pending: [], activity: [] }, { id: "thread", kind: "direct" } as Conversation, origin);
	fireEvent.click(screen.getByText(task.title));
	expect(navigate).toHaveBeenLastCalledWith(
		expect.objectContaining({ search: "lang=zh&activity=items&focus=waiting" }),
		{
			replace: false,
			state: { focusOrigin: { key: "opener", conversationId: "thread", itemId: task.id, avatar: origin === "avatar" } },
		},
	);
});

test("activity shows running tasks and preserves pending questions, decisions, replies and results", () => {
	show({
		items: [
			{ ...task, id: "active", state: "running", title: "核对行程", endedAt: null },
			task,
			{ ...task, id: "done", state: "completed", result: "整理了 6 张" },
		],
		pending: [{ ...event, kind: "question", id: "done", messageId: "question", title: "要不要继续？" }],
		activity: [{ ...event, id: task.id, kind: "reply", title: "相册已读", labels: ["读取相册"], messageId: "reply" }],
	});
	expect(screen.getByRole("button", { name: /核对行程.*进行中/ })).toBeVisible();
	expect(screen.getByRole("button", { name: /要不要继续/ })).toBeVisible();
	expect(screen.getAllByText(task.title)).toHaveLength(2);
	expect(screen.queryByText("读取相册")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /相册已读/ }));
	expect(navigate).toHaveBeenCalledWith(
		"/messages/thread",
		expect.objectContaining({ state: { statusMessageId: "reply" } }),
	);
	fireEvent.click(screen.getByRole("button", { name: /整理了 6 张/ }));
	expect(navigate).toHaveBeenLastCalledWith(
		{ pathname: "/ai", search: `lang=zh&activity=items&focus=done`, hash: "#anchor" },
		{ replace: false, state: null },
	);
	expect(screen.queryByText(/待办 ·/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /整理相册.*待办/ }));
	expect(navigate).toHaveBeenLastCalledWith(
		{ pathname: "/ai", search: `lang=zh&activity=items&focus=waiting`, hash: "#anchor" },
		{ replace: false, state: null },
	);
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
	expect(screen.queryByText(/后台整理|更早的记录/)).toBeNull();
	expect(screen.getByText("临时下载")).toBeVisible();
	expect(screen.getByText("空白检查")).toBeVisible();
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
		items: [{ ...task, id: "detail", title: "整理报告", source: "visit", state: "completed", result: "报告已整理" }],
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

test("item selection preserves the active chat, other query parameters and fragment", () => {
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
	for (const [title, id] of [
		["另一个助手", "other"],
		["群聊事项", "group"],
		[task.title, "waiting"],
	] as const) {
		fireEvent.click(screen.getByText(title));
		expect(navigate).toHaveBeenLastCalledWith(
			{
				pathname: id === "other" ? "/ai/other-chat" : "/ai",
				search: `lang=zh&activity=items&focus=${id}`,
				hash: "#anchor",
			},
			{ replace: false, state: null },
		);
	}
});

test("one list uses the newest update, brief text and the assigned icon", () => {
	const first = {
		...task,
		id: "latest",
		title: "整理记录的长标题",
		briefTitle: "核对交通",
		iconId: "mail" as const,
		latestSummary: "出发时间改到周五",
		updatedAt: new Date(now.getTime() + 1000).toISOString(),
	};
	show({
		items: [
			{ ...task, state: "completed", id: "done" },
			first,
			{ ...task, id: "old", state: "failed", endedAt: "2025-11-11T12:00:00Z" },
		],
		activity: [],
		pending: [],
	});
	const list = screen.getByRole("list", { name: "事项" });
	expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("核对交通");
	const row = within(list).getByRole("button", { name: /核对交通.*出发时间改到周五/ });
	expect(row.querySelector("img")).toHaveAttribute("data-task-icon", "mail");
	expect(row.querySelector("img")).toHaveAttribute("data-task-style", "soft");
	expect(list).not.toHaveTextContent(/等待与失败|已结束|整理记录的长标题/);
	expect(within(list).queryByRole("heading")).toBeNull();
	fireEvent.click(row);
	expect(navigate.mock.lastCall?.[0].search).toContain("focus=latest");
});

test("a newer result represents its group without losing earlier waiting work", () => {
	const previous = { ...task, id: "pending", groupId: "trip", title: "查车票", endedAt: "2025-11-10T12:00:00Z" };
	const latest = {
		...task,
		groupId: "trip",
		title: "核对车次",
		state: "completed" as const,
		latestSummary: "周五出发",
	};
	show({ items: [previous, latest], activity: [], pending: [] });
	expect(screen.getAllByRole("listitem")).toHaveLength(1);
	expect(screen.getByText(/另有 1 项未结束.*周五出发/)).toBeVisible();
	fireEvent.click(screen.getByText("核对车次"));
	expect(navigate.mock.lastCall?.[0].search).toContain("focus=waiting");
});

test("filing ongoing work is a menu action and never stops it", () => {
	const running = { ...task, id: "run", title: "核对行程", state: "running" as const, endedAt: null };
	show({ items: [running], activity: [], pending: [] });
	const button = screen.getByRole("button", { name: /核对行程/ });
	expect(screen.queryByRole("button", { name: /标记为已完成/ })).toBeNull();
	fireEvent.keyDown(button, { key: "F10", shiftKey: true });
	fireEvent.click(screen.getByRole("button", { name: "标记完成，后台仍会继续执行" }));
	expect(running.state).toBe("running");
	expect(button).toHaveTextContent("你已标记完成");
	fireEvent.contextMenu(button);
	fireEvent.click(screen.getByRole("button", { name: "撤销完成标记" }));
	expect(button).not.toHaveTextContent("你已标记完成");
});
test("a pending checkpoint keeps its question in the list even if the previous run stopped", () => {
	const pending = { ...task, failureReason: "subtask_budget_limit", waitingReason: "要继续整理吗？" };
	show({ items: [pending], pending: [], activity: [] });
	expect(screen.getByRole("button", { name: /整理相册.*待办.*要继续整理吗/ })).toBeVisible();
	expect(screen.queryByText(/这次没有回复/)).toBeNull();
});

test("activity progress does not treat a pending checkpoint as a failed reply", () => {
	item.mockReturnValueOnce({
		data: { ...task, failureReason: "subtask_budget_limit", waitingReason: "Continue sorting?", steps: [] },
	});
	showActivity();
	expect(screen.queryAllByText(/No reply this time/)).toHaveLength(0);
	expect(screen.getByText(/Continue sorting/)).toBeVisible();
});

test("a completed item does not reappear in progress from a stale running copy", () => {
	show({
		items: [
			{ ...task, state: "completed" },
			{ ...task, state: "running", endedAt: null },
			{ ...task, state: "failed", failureReason: "device_offline" },
			{ ...task, id: "another", state: "running", endedAt: null, title: "复核" },
		],
		activity: [],
		pending: [],
	});
	expect(screen.getAllByText(task.title)).toHaveLength(1);
	expect(screen.getByRole("button", { name: /整理相册.*本次执行结束/ })).toBeVisible();
	expect(screen.queryByRole("region", { name: "等待与失败" })).toBeNull();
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

test("task status and schedule activity have distinct actions", () => {
	const item: ItemSummary = { ...task, title: "旅行", iconId: "mail" };
	show({
		items: [item],
		pending: [],
		activity: [{ ...event, id: "run", kind: "schedule", title: "日程提醒", targetId: "schedule", state: "running" }],
	});
	expect(screen.getByRole("button", { name: /旅行.*待办/ })).toBeEnabled();
	const button = screen.getByRole("button", { name: /日程提醒/ });
	expect(button.querySelector("img")).toHaveAttribute("data-task-icon", "calendar");
	fireEvent.click(button);
	expect(push.mock.lastCall?.[0].icon.props).toMatchObject({ variant: "soft", iconId: "calendar" });
});
test("named links stay readable in activity and on the opened page", () => {
	show({ items: [{ ...task, title: "查看 [会面录音](https://example.com/recording)" }], activity: [], pending: [] });
	expect(screen.queryByText(/https:/)).toBeNull();
	fireEvent.click(screen.getByText("查看 会面录音"));
	expect(navigate).toHaveBeenLastCalledWith(
		{ pathname: "/ai", search: `lang=zh&activity=items&focus=waiting`, hash: "#anchor" },
		{ replace: false, state: null },
	);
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

test("activity exposes progress without embedding a duplicate report or execution steps", () => {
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
	expect(screen.queryByRole("list", { name: "Progress" })).toBeNull();
	expect(view.container.querySelector("[data-quote-host]")).not.toBeNull();
	expect(screen.queryByText(/Latest row|Outdated row|Collect receipts/)).toBeNull();
	expect(screen.getByRole("button", { name: "Open full task" })).toBeVisible();
});

test("the activity route belongs to the side pane and must never trigger an extra avatar popover", () => {
	const show = () =>
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<WebChatPopover
					label="Bot"
					trigger={(props) => (
						<button type="button" {...props}>
							Status
						</button>
					)}
				>
					{() => <p>My activity</p>}
				</WebChatPopover>
			</I18nextProvider>,
		);
	try {
		vi.stubGlobal("location", { hostname: "127.0.0.1", pathname: "/ai", search: "?activity=items&focus=waiting" });
		show();
		expect(screen.queryByText("My activity")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Status" }));
		expect(screen.getByText("My activity")).toBeVisible();
	} finally {
		vi.unstubAllGlobals();
	}
});

test("return to an item list restores expanded page, scroll position and local marks without overwriting waiting facts", () => {
	const items = Array.from({ length: 29 }, (_, i) => ({
		...task,
		botMemberId: "return-bot",
		state: "completed" as const,
		id: `file-${i}`,
		title: `行程${i}`,
	}));
	const pending = { ...task, botMemberId: "return-bot", startedAt: "2026-01-01T00:00:00Z", endedAt: null };
	const open = vi.fn();
	const page = () =>
		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<div className="overflow-y-auto" data-testid="scroll">
					<ItemGroups botId="return-bot" openItem={open} items={[pending, ...items]} name={() => undefined} />
				</div>
			</I18nextProvider>,
		);
	const before = page();
	expect(screen.getAllByRole("listitem")).toHaveLength(30);
	fireEvent.contextMenu(screen.getByText("整理相册"));
	fireEvent.click(screen.getByRole("button", { name: "标记为已完成" }));
	screen.getByTestId("scroll").scrollTop = 732;
	fireEvent.click(screen.getByText("行程8"));
	expect(open).toHaveBeenCalledOnce();
	before.unmount();
	page();
	expect(screen.getAllByRole("listitem")).toHaveLength(30);
	expect(screen.getByTestId("scroll").scrollTop).toBe(732);
	expect(screen.getByText(/你已标记完成 · 待办/)).toBeVisible();
	fireEvent.contextMenu(screen.getByText("整理相册"));
	fireEvent.click(screen.getByRole("button", { name: "撤销完成标记" }));
	expect(screen.getByText("待办")).toBeVisible();
});

test("old waits and failed work stay visible until explicitly filed", () => {
	const quiet = {
		...task,
		id: "quiet",
		title: "历史申请",
		deferred: true as const,
		waitingReason: "请关闭正在编辑的文档",
		endedAt: "2026-01-01T00:00:00Z",
	};
	const failed = {
		...task,
		id: "offline",
		title: "整理下载",
		state: "failed" as const,
		failureReason: "model_unavailable",
	};
	show({
		items: [task, quiet, failed, { ...task, id: "done", state: "completed", title: "已交付日程" }],
		pending: [],
		activity: [],
	});
	const list = screen.getByRole("list", { name: "事项" });
	expect(screen.queryByText("稍后处理")).toBeNull();
	expect(within(list).getByRole("button", { name: /历史申请.*请关闭正在编辑的文档/ })).toBeVisible();
	expect(within(list).getByRole("button", { name: /整理下载.*失败.*模型暂时不可用/ })).toBeVisible();
	for (const row of [quiet, failed]) {
		const button = within(list).getByRole("button", { name: new RegExp(row.title) });
		fireEvent.contextMenu(button);
		fireEvent.click(within(list).getByRole("button", { name: "标记为已完成" }));
		expect(button).toHaveTextContent("你已标记完成");
		fireEvent.contextMenu(button);
		fireEvent.click(within(list).getByRole("button", { name: "撤销完成标记" }));
		expect(button).not.toHaveTextContent("你已标记完成");
	}
});

test("recent failures are not pushed off the first page by older waits", () => {
	const older = Array.from({ length: 9 }, (_, i) => ({
		...task,
		id: `pending${i}`,
		title: `旧事项${i}`,
		deferred: true as const,
		endedAt: "2026-01-01T00:00:00Z",
	}));
	show({
		items: [...older, { ...task, state: "failed", result: "文件正在使用，无法写入。" }],
		activity: [],
		pending: [],
	});
	const group = screen.getByRole("list", { name: "事项" });
	expect(within(group).getAllByRole("listitem")[0]).toHaveTextContent("文件正在使用，无法写入。");

	expect(within(group).getAllByRole("listitem")).toHaveLength(10);
});

test("long waiting reports have a readable list preview when no generated summary is available", () => {
	show({ items: [{ ...task, result: "已整理照片。\n\n还有两张缺日期，先跳过吗？" }], pending: [], activity: [] });
	expect(screen.getByRole("button", { name: /整理相册.*待办.*已整理照片.*先跳过吗/ })).toBeVisible();
});

test("legacy summaries omit local paths and device identifiers without hiding the finding", () => {
	show({
		items: [
			{
				...task,
				state: "completed",
				result:
					"Mac（deviceId: dev_12345678）与 dev01M9QVG6EMJ84MF2XAE1ED51S9 已检查 /Users/test/project。仍有两处失败。",
			},
		],
		pending: [],
		activity: [],
	});
	expect(screen.getByText(/仍有两处失败/)).toBeVisible();
	expect(screen.queryByText(/deviceId|dev01M9|12345678|Users/)).toBeNull();
});

test("one server item opens the aggregate with the waiting reason even when a newer result exists", () => {
	const row = {
		...task,
		id: "root",
		executionId: "pending",
		executionIds: ["root", "pending", "latest"],
		waitingReason: "请选文件夹",
	};
	show({
		items: [row, { ...task, id: "latest", title: "Old duplicate", state: "completed" }],
		activity: [],
		pending: [],
	});
	expect(screen.queryByText("Old duplicate")).toBeNull();
	fireEvent.click(screen.getByText("请选文件夹"));
	expect(navigate).toHaveBeenLastCalledWith(
		expect.objectContaining({ search: "lang=zh&activity=items&focus=root&overview=root" }),
		expect.anything(),
	);
});
