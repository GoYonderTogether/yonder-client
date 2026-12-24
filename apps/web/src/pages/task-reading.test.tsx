// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ItemDetail } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { isReadingTask, TaskReading } from "./task-reading.tsx";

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
function view(overrides: Partial<ItemDetail> = {}) {
	return (
		<I18nextProvider i18n={i18n}>
			<TaskReading item={{ ...task, ...overrides }} />
		</I18nextProvider>
	);
}

test("result and instructions mount independently, preserve markdown and close on task change", () => {
	const { rerender } = render(view());
	expect(screen.getByText("本周新增两种。")).toBeVisible();
	const result = screen.getByRole("button", { name: "详细结果", expanded: false });
	const instructions = screen.getByRole("button", { name: "任务说明", expanded: false });
	expect(screen.queryByText("白鹭")).toBeNull();
	expect(screen.queryByText("比对两份清单。")).toBeNull();
	fireEvent.click(result);
	expect(screen.getByText("白鹭").closest("li")).toBeTruthy();
	expect(screen.queryByText("比对两份清单。")).toBeNull();
	fireEvent.click(instructions);
	expect(screen.getByText("比对两份清单。").closest("p")).toBeTruthy();
	expect(screen.getByText("只使用确认过的记录。").closest("p")).toBeTruthy();
	fireEvent.click(result);
	expect(screen.queryByText("白鹭")).toBeNull();
	expect(screen.getByText("比对两份清单。")).toBeVisible();
	rerender(view({ id: "next", source: "schedule_run" }));
	expect(screen.queryByText("比对两份清单。")).toBeNull();
	expect(screen.getByRole("button", { name: "任务说明", expanded: false })).toBeVisible();
});

test("only distinct readable events appear, chronologically with latest at bottom, without tool data or arbitrary report opening", () => {
	const at = "2026-12-01T00:03:00Z";
	render(
		view({
			result: "先讲一下历史。\n\n随后还有详细情况。",
			steps: [
				{ kind: "internal", detail: { label: "读取记录", arguments: "private" }, at },
				{ kind: "internal", detail: { label: "读取记录" }, at: "2026-12-01T00:04:00Z" },
				{ kind: "internal", detail: { label: "比对上周清单" }, at: "2026-12-01T00:05:00Z" },
				{ kind: "internal", detail: { label: '{"args":"private"}' }, at },
				{ kind: "internal", detail: { tool: "private" }, at },
			],
		}),
	);
	expect(screen.queryByText(/private|internal|先讲/)).toBeNull();
	expect(screen.getAllByText("比对上周清单")).toHaveLength(1);
	const timeline = screen.getByRole("list", { name: "进展" });
	const earlier = screen.getByRole("button", { name: "更早的进展" });
	expect(earlier.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	expect(within(timeline).getAllByRole("listitem")).toHaveLength(3);
	expect(timeline.children[0]).toHaveTextContent("读取记录");
	expect(timeline.children[0]?.querySelector("time")).toHaveAttribute("datetime", "2026-12-01T00:04:00Z");
	expect(timeline.children[1]).toHaveTextContent("比对上周清单");
	expect(timeline.children[1]?.querySelector("time")).toHaveAttribute("datetime", "2026-12-01T00:05:00Z");
	expect(timeline.children[2]?.querySelector("time")).toHaveAttribute("datetime", task.endedAt);
	expect(within(timeline).queryByText("任务已发起")).toBeNull();
	fireEvent.click(earlier);
	expect(within(timeline).getAllByRole("listitem")).toHaveLength(4);
	expect(timeline).not.toHaveTextContent(/private|internal/);
	expect(timeline.firstChild).toHaveTextContent("任务已发起");
	expect(timeline.lastElementChild?.querySelector("time")).toHaveAttribute("datetime", task.endedAt);
});

test("a pending decision remains visible exactly once with or without waitingReason", () => {
	const question = "要把池鹭加入清单吗？";
	const pending = { state: "waiting_user", result: question, instruction: question } as const;
	const { rerender } = render(view(pending));
	expect(screen.getAllByText(question)).toHaveLength(1);
	expect(screen.getByText("等你确认")).toBeVisible();
	expect(screen.queryByRole("button", { name: "详细结果" })).toBeNull();
	rerender(view({ ...pending, waitingReason: question }));
	expect(screen.getAllByText(question)).toHaveLength(1);
	expect(screen.queryByRole("list", { name: "进展" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /执行记录/, expanded: false }));
	expect(screen.getByText("任务已发起")).toBeVisible();
	expect(screen.getAllByText("等你确认")).toHaveLength(1);
});

test("short outcomes stay visible once and ordinary conversations and meetings are unaffected", () => {
	render(view({ source: "schedule_run", result: "整理完成。", instruction: null }));
	expect(screen.getAllByText("整理完成。")).toHaveLength(1);
	expect(screen.queryByRole("button")).toBeNull();
	expect(isReadingTask(task)).toBe(true);
	expect(isReadingTask({ ...task, source: "schedule_run" })).toBe(true);
	for (const source of ["conversation", "meeting", "visit"] as const)
		expect(isReadingTask({ ...task, source })).toBe(false);
});

test.each(["subtask", "schedule_run"] as const)(
	"%s shows the opening of a long report before its execution history",
	(source) => {
		const opening = "首批记录仅覆盖湿地。";
		const ending = "第二天新增一项观察。";
		const result = ["## 观察记录", opening, "林间记录仍需复核。".repeat(44), ending].join("\n\n");
		const steps = [{ kind: "internal", at: task.startedAt, detail: { label: "查询清单", arguments: "private" } }];
		const { rerender } = render(view({ source, result, steps }));
		expect(screen.getByText("结果预览")).toBeVisible();
		expect(screen.getByText(opening).closest("p")).toBeTruthy();
		expect(screen.getByText(/^林间/).textContent).toMatch(/复核。$/u);
		expect(screen.queryByText(/第二天|查询清单|private/)).toBeNull();
		const expand = screen.getByRole("button", { name: "展开全文", expanded: false });
		const history = screen.getByRole("button", { name: /执行记录/, expanded: false });
		expect(expand.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		fireEvent.click(expand);
		expect(screen.getByText(ending)).toBeVisible();
		expect(screen.getAllByText(opening)).toHaveLength(1);
		fireEvent.click(history);
		expect(screen.getByText("查询清单")).toBeVisible();
		expect(screen.queryByText(/private/)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "收起全文" }));
		expect(screen.queryByText(ending)).toBeNull();
		fireEvent.click(expand);
		rerender(view({ id: "new", source, result, steps }));
		expect(screen.queryByText(/第二天|查询清单/)).toBeNull();
	},
);

test("a long single paragraph stays bounded and a pending decision wins over the report", () => {
	const result = `${"🦢".repeat(500)}文末`;
	const { rerender } = render(view({ result }));
	expect(screen.getByText(/^🦢/u).textContent).toBe("🦢".repeat(168));
	expect(screen.queryByText(/文末/)).toBeNull();
	rerender(view({ result, state: "waiting_user", waitingReason: "需要继续吗？" }));
	expect(screen.getByText("需要继续吗？")).toBeVisible();
	expect(screen.queryByText(/文末|结果预览/)).toBeNull();
	expect(screen.getByRole("button", { name: "详细结果", expanded: false })).toBeVisible();
});
