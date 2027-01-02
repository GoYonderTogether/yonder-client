// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ItemDetail, Message } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { focusInChat } from "./item-focus.ts";
import { TaskChatHeader } from "./task-detail.tsx";
import { TaskProgress } from "./task-progress.tsx";

const task: ItemDetail = {
	id: "bird",
	source: "subtask",
	title: "整理观鸟记录",
	botMemberId: "bot",
	conversationId: "thread",
	startedAt: "2026-12-01T00:00:00Z",
	endedAt: "2026-12-01T00:10:00Z",
	state: "completed",
	failureReason: null,
	instruction: "比对两份清单。\n\n只使用确认过的记录。",
	result: "## 记录\n\n- 白鹭\n- 池鹭\n\n结论：本周新增两种。",
	steps: [],
	pausable: false,
	cancellable: false,
};
const i18n = createI18n("zh-CN");
afterEach(() => vi.restoreAllMocks());
function view(overrides: Partial<ItemDetail> = {}, messages: Message[] = []) {
	return (
		<I18nextProvider i18n={i18n}>
			<TaskProgress item={{ ...task, ...overrides }} messages={messages} />
		</I18nextProvider>
	);
}

test("short outcomes appear directly beside progress and never expose instructions", () => {
	render(view({ progressMarkdown: "已核对所有清单。", result: "本周新增两种。" }));
	expect(screen.getByText("已核对所有清单。")).toBeVisible();
	expect(screen.getByText("本周新增两种。")).toBeVisible();
	expect(screen.queryByRole("button", { name: "详细结果" })).toBeNull();
	expect(screen.queryByText(/比对两份清单/)).toBeNull();
});

test("start remains visible and progress reveals only meaningful events five at a time", () => {
	const item = {
		...task,
		steps: [{ kind: "tool_started", at: task.startedAt, detail: { label: "internal", tool: "private" } }],
		updates: Array.from({ length: 12 }, (_, i) => ({
			id: String(i),
			title: `观察${i}`,
			state: i === 0 ? "waiting_user" : "completed",
			at: new Date(Date.parse(task.startedAt) + i * 1000).toISOString(),
		})),
	};
	render(
		<I18nextProvider i18n={i18n}>
			<TaskChatHeader item={item} />
			<TaskProgress item={item} />
		</I18nextProvider>,
	);
	const timeline = screen.getByRole("list", { name: "进展" });
	expect(screen.getByText("任务已发起")).toBeVisible();
	expect(screen.queryByText("观察6")).toBeNull();
	expect(screen.getByText("观察7")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "更早的进展" }));
	expect(screen.getByText("观察2")).toBeVisible();
	expect(screen.queryByText("观察1")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "定位待处理进展" }));
	expect(within(timeline).getAllByRole("listitem")).toHaveLength(13);
	expect(timeline).not.toHaveTextContent(/tool_started|private|internal/);
	fireEvent.click(screen.getByRole("button", { name: /标记为已完成.*观察0/ }));
	expect(screen.getByText(/你已标记完成/)).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: /撤销完成标记.*观察0/ }));
	expect(screen.queryByText(/你已标记完成/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "进展" }));
	expect(timeline).not.toBeVisible();
});

test("a pending decision remains visible exactly once with or without waitingReason", () => {
	const question = "要把池鹭加入清单吗？";
	const pending = { state: "waiting_user", result: question, instruction: question } as const;
	const { rerender } = render(view(pending));
	expect(screen.getAllByText(question)).toHaveLength(1);
	expect(screen.queryByText("等你确认")).toBeNull();
	expect(screen.queryByRole("button", { name: "详细结果" })).toBeNull();
	rerender(view({ ...pending, waitingReason: question }));
	expect(screen.getAllByText(question)).toHaveLength(1);
	expect(screen.queryByRole("list", { name: "进展" })).toBeNull();
	expect(screen.queryByText("执行记录")).toBeNull();
	expect(screen.queryByText("等你确认")).toBeNull();
});

test("short outcomes stay visible once and ordinary conversations and meetings are unaffected", () => {
	render(view({ source: "schedule_run", result: "整理完成。", instruction: null }));
	expect(screen.getAllByText("整理完成。")).toHaveLength(1);
	expect(screen.queryByRole("button")).toBeNull();
	expect(focusInChat(task)).toBe(true);
	expect(focusInChat({ ...task, source: "schedule_run" })).toBe(true);
	for (const source of ["conversation", "meeting", "visit"] as const)
		expect(focusInChat({ ...task, source })).toBe(false);
});

test.each(["subtask", "schedule_run"] as const)(
	"%s folds the rendered chat message without truncating Markdown or exposing execution history",
	(source) => {
		vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(1200);
		const opening = "首批记录仅覆盖湿地。";
		const ending = "第二天新增一项观察。";
		const result = ["## 观察记录", opening, "林间记录仍需复核。".repeat(44), `**${ending}**`].join("\n\n");
		const steps = [{ kind: "internal", at: task.startedAt, detail: { label: "查询清单", arguments: "private" } }];
		const { rerender } = render(view({ source, result, steps, latestSummary: "已完成复核。" }));
		expect(screen.queryByText("结果预览")).toBeNull();
		expect(screen.getByText("已完成复核。").closest(".long-message-body")).toBeNull();
		expect(screen.getByText(opening).closest("p")).toBeTruthy();
		const body = screen.getByText(opening).closest(".long-message-body");
		expect(body).toHaveAttribute("data-long-message-collapsed", "true");
		expect(screen.getByText(ending).tagName).toBe("STRONG");
		expect(body).toContainElement(screen.getByText(ending));
		expect(screen.queryByText(/查询清单|private/)).toBeNull();
		const expand = screen.getByRole("button", { name: "展开全文", expanded: false });
		expect(screen.queryByText("执行记录")).toBeNull();
		fireEvent.click(expand);
		expect(body).not.toHaveAttribute("data-long-message-collapsed");
		expect(screen.getByText(ending)).toBeVisible();
		expect(screen.getAllByText(opening)).toHaveLength(1);
		expect(screen.queryByText("查询清单")).toBeNull();
		expect(screen.queryByText(/private/)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "收起", expanded: true }));
		expect(body).toHaveAttribute("data-long-message-collapsed", "true");
		fireEvent.click(expand);
		rerender(view({ id: "new", source, result, steps }));
		expect(screen.getByRole("button", { name: "展开全文", expanded: false })).toBeVisible();
	},
);

test("short rendered messages keep all characters and a pending question never folds", () => {
	const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(180);
	const result = `${"🦢".repeat(500)}文末`;
	const { rerender } = render(view({ result }));
	expect(screen.getByText(/^🦢/u).textContent).toBe(result);
	expect(screen.queryByRole("button", { name: "展开全文" })).toBeNull();
	height.mockReturnValue(1300);
	rerender(view({ result, state: "waiting_user", progressMarkdown: "请复核。", waitingReason: "需要继续吗？" }));
	expect(screen.getByText("需要继续吗？")).toBeVisible();
	expect(screen.getByText(/文末/)).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
});

test("a long progress note and a long result expand independently", () => {
	vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(1200);
	render(view({ progressMarkdown: "正在整理。", result: "已整理完成。" }));
	const [progress, result] = screen.getAllByRole("button", { name: "展开全文" });
	if (!progress || !result) throw new Error("Expected both message controls");
	fireEvent.click(progress);
	expect(progress).toHaveAttribute("aria-expanded", "true");
	expect(result).toHaveAttribute("aria-expanded", "false");
});

test("a folded technical report shows its plain opening once and keeps evidence behind the disclosure", () => {
	const first = "已完成[观鸟清单](https://example.org/private)的核对。周五有新增记录。";
	const result = `${first}\n\n文件 /Users/test/notes.md run_id: run_abcdef`;
	const { container, rerender } = render(view({ result }, [{ body: "开始核对。" } as Message]));
	expect(screen.getByText("已完成观鸟清单的核对。周五有新增记录。")).toBeVisible();
	expect(container.innerHTML).not.toMatch(/example.org|Users|run_abcdef/);
	fireEvent.click(screen.getByRole("button", { name: "详细结果", expanded: false }));
	expect(container.textContent?.match(/周五有新增记录/g)).toHaveLength(1);
	expect(container).toHaveTextContent("/Users/test/notes.md");
	fireEvent.click(screen.getByRole("button", { name: "详细结果", expanded: true }));
	expect(screen.getByText(/周五有新增记录/)).toBeVisible();
	expect(container.innerHTML).not.toMatch(/example.org|Users|run_abcdef/);
	rerender(view({ result }, [{ body: first } as Message]));
	expect(screen.queryByText(/周五有新增记录/)).toBeNull();
	rerender(view({ result, progressMarkdown: "已核对。" }));
	expect(screen.queryByText(/周五有新增记录/)).toBeNull();
	rerender(view({ result, latestSummary: "已整理。" }));
	expect(screen.queryByText(/周五有新增记录/)).toBeNull();
});

test("the opening can exceed a list summary but is never cut mid-sentence", () => {
	const first =
		"已经核对了北岸、南岸和西岸三个地点过去两周的观鸟记录，按观察时间合并了同一天的重复记录，并将新发现的鸟类按地点整理成清单。本次仅统计有照片的观察，未附照片的记录还需要复核。";
	const { rerender } = render(view({ result: `${first}\n\n文件 /tmp/data` }));
	expect(screen.getByText(first)).toBeVisible();
	rerender(view({ result: `${first.repeat(3)}\n\n文件 /tmp/data` }));
	expect(screen.queryByText(/已经核对了/)).toBeNull();
});

test.each(["查看 /Users/test/notes.md", "编号 run_id: run_abcdef", "记录 1a53f099-fe37-42d8-ad21-e71daeaf25ba"])(
	"technical openings remain private until expanded: %s",
	(first) => {
		render(view({ result: `${first}\n\n详情 /tmp/data` }));
		expect(screen.queryByText(/查看|编号|记录|Users|run_abcdef|1a53f099|tmp/)).toBeNull();
		expect(screen.getByRole("button", { name: "详细结果", expanded: false })).toBeVisible();
	},
);

test("the question stays visible while technical evidence requires explicit disclosure", () => {
	const result = "查看 /Users/test/notes.md\n\n要保留吗？";
	render(view({ state: "waiting_user", result, waitingReason: "要保留吗？" }));
	expect(screen.getAllByText("要保留吗？")).toHaveLength(1);
	expect(screen.queryByText(/Users/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "详细结果", expanded: false }));
	expect(screen.getByText(/Users/)).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "详细结果", expanded: true }));
	expect(screen.queryByText(/Users/)).toBeNull();
});

test.each([
	["completed", "本次执行结束"],
	["failed", "失败"],
	["running", "进行中"],
	["cancelled", "已取消"],
	["paused", "已暂停"],
] as const)("an item without milestones reports the actual state once without an empty timeline %s", (state, label) => {
	const item = {
		...task,
		state,
		endedAt: state === "completed" || state === "failed" ? task.endedAt : null,
		latestSummary: "近期情况",
		steps: [{ kind: "tool_started", at: task.startedAt, detail: { label: "internal" } }],
	};
	const { container } = render(
		<I18nextProvider i18n={i18n}>
			<TaskChatHeader item={item} />
			<TaskProgress item={item} />
		</I18nextProvider>,
	);
	expect(screen.queryByRole("list", { name: "进展" })).toBeNull();
	expect(screen.getByText(label)).toBeVisible();
	expect(container).not.toHaveTextContent(/internal|tool_started|任务已发起/);
	expect(screen.getAllByText(/近期情况/)).toHaveLength(1);
	if (state === "failed" || state === "cancelled") expect(container).not.toHaveTextContent(/本周新增两种/);
	const stamp = container.querySelector("header time");
	expect(stamp).toHaveAttribute("datetime", item.endedAt ?? item.startedAt);
	expect(stamp?.textContent).toContain("2026");
});

test("a real updated time takes priority over the end time, even with curated progress", () => {
	const item = {
		...task,
		updatedAt: "2026-12-02T00:10:45Z",
		updates: [{ id: "bird-1", title: "已核对记录", state: "completed", at: task.startedAt }],
	};
	const { container } = render(
		<I18nextProvider i18n={i18n}>
			<TaskChatHeader item={item} />
			<TaskProgress item={item} />
		</I18nextProvider>,
	);
	expect(container.querySelector("header time")).toHaveAttribute("datetime", item.updatedAt);
	fireEvent.click(screen.getByRole("button", { name: "进展", expanded: false }));
	const timeline = screen.getByRole("list", { name: "进展" });
	expect(within(timeline).getAllByRole("listitem")).toHaveLength(2);
	expect(within(timeline).getByText("已核对记录")).toBeVisible();
});

test("progress stays open when it is the only content, or when a new step needs attention", () => {
	const update = { id: "check", title: "核对记录", at: task.startedAt };
	const withStep = (state: string, result: string | null) => {
		const item = { ...task, result, updates: [{ ...update, state }] };
		return view(item);
	};
	const { rerender } = render(withStep("completed", null));
	expect(screen.getByText("核对记录")).toBeVisible();
	rerender(withStep("completed", task.result));
	expect(screen.getByText("核对记录")).not.toBeVisible();
	rerender(withStep("failed", task.result));
	expect(screen.getByText("核对记录")).toBeVisible();
	rerender(withStep("waiting_user", task.result));
	expect(screen.getByText("核对记录")).toBeVisible();
});

const waitingResult = "已完成前两次核对。\n\n两份记录的时间不同。\n\n请确认用哪一份？";
function progress(overrides: Partial<ItemDetail>) {
	return (
		<I18nextProvider i18n={i18n}>
			<TaskChatHeader item={{ ...task, state: "waiting_user", result: waitingResult, ...overrides }} />
			<TaskProgress item={{ ...task, state: "waiting_user", result: waitingResult, ...overrides }} />
		</I18nextProvider>
	);
}

test.each(["subtask", "schedule_run"] as const)(
	"%s shows current progress and the last question without redundant status milestones",
	(source) => {
		render(progress({ source }));
		expect(screen.queryByRole("button", { name: "进展" })).toBeNull();
		for (const line of waitingResult.split("\n\n")) expect(screen.getByText(line)).toBeVisible();
	},
);

test("the last question in a long wait survives a summary and formatted result", () => {
	render(
		progress({
			result: `## 已核对\n\n${"池鹭记录待核实。".repeat(120)}\n\n**请核实最终时间。**`,
			latestSummary: "尚未完成",
		}),
	);
	expect(screen.getByText("请核实最终时间。")).toBeVisible();
	expect(screen.getByText(/尚未完成/)).toBeVisible();
});

test("a distinct waiting reason and report are both available", () => {
	render(progress({ waitingReason: "等待选择数据来源" }));
	expect(screen.getByText(/等待选择数据来源/)).toBeVisible();
	expect(screen.getByText("已完成前两次核对。")).toBeVisible();
});

test("a question already in the report is not repeated", () => {
	render(progress({ waitingReason: "请确认用哪一份？" }));
	expect(screen.getAllByText(/请确认用哪一份/)).toHaveLength(1);
	expect(screen.getByText("两份记录的时间不同。")).toBeVisible();
});

test("a short question appears once", () => {
	render(progress({ result: "可以继续吗？" }));
	expect(screen.getAllByText(/可以继续吗？/)).toHaveLength(1);
});

test("reason alone remains readable when there is no report", () => {
	render(progress({ result: null, waitingReason: "等待访问许可" }));
	expect(screen.getByText(/等待访问许可/)).toBeVisible();
});

test("no invented question, raw instruction or tool failure when evidence is missing", () => {
	const { container } = render(progress({ result: null, failureReason: "unknown_error", instruction: "private" }));
	expect(container).not.toHaveTextContent(/任务已发起/);
	expect(container).not.toHaveTextContent(/unknown_error|private|确认吗/);
});

test("a resumed task drops the old question and keeps the new device wait", () => {
	const { rerender } = render(progress({}));
	expect(screen.getByText("两份记录的时间不同。")).toBeVisible();
	rerender(progress({ state: "running", endedAt: null, result: null, waitingReason: "等待电脑返回作业结果" }));
	expect(screen.queryByText("两份记录的时间不同。")).toBeNull();
	expect(screen.getByText(/等待电脑返回作业结果/)).toBeVisible();
});

test("running shows a user-facing activity label and never a raw tool or argument", () => {
	const { container } = render(
		progress({
			state: "running",
			endedAt: null,
			result: null,
			activity: { currentLabel: "比对湿地鸟类清单", currentTool: "internal", at: task.startedAt, lastError: "private" },
		}),
	);
	expect(container).toHaveTextContent("比对湿地鸟类清单");
	expect(container).not.toHaveTextContent(/internal|private/);
});

test("uses a brief title without losing the original name", () => {
	render(progress({ briefTitle: "观鸟清单" }));
	expect(screen.getByRole("heading", { name: "观鸟清单" })).toHaveAttribute("title", task.title);
});

test("a single long pending paragraph keeps its final action", () => {
	const result = `${"已按地点分类。".repeat(120)}最后请确认日期。`;
	render(progress({ result }));
	expect(screen.getByText(result)).toBeVisible();
});

test("curated Markdown keeps the actionable question and the original report accessible", () => {
	const { container } = render(
		progress({
			progressMarkdown: "**已整理四天记录**\n\n- 周五仍有两个版本。",
			latestSummary: "已整理四天记录",
			waitingReason: "要采用上午的版本吗？",
			result: "已核对原始记录，周五两次记录时间不同。",
		}),
	);
	expect(screen.getByText("已整理四天记录").closest("strong")).toBeTruthy();
	expect(screen.getByText("周五仍有两个版本。").closest("li")).toBeTruthy();
	expect(screen.getByText("要采用上午的版本吗？")).toBeVisible();
	expect(container).toHaveTextContent("已核对原始记录");
	expect(screen.queryByRole("button", { name: "详细结果" })).toBeNull();
	expect(screen.getByText(/已核对原始记录/)).toBeVisible();
});

test("Markdown is not repeated as an original result or as a second question", () => {
	render(
		progress({
			progressMarkdown: "已经检查过了。\n\n需要再试吗？",
			result: "需要再试吗？",
			waitingReason: "需要再试吗？",
		}),
	);
	expect(screen.getAllByText("需要再试吗？")).toHaveLength(1);
	expect(screen.queryByRole("button", { name: "详细结果" })).toBeNull();
});
