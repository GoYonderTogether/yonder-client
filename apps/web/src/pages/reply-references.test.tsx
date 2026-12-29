// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { Run } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { SidePanelProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { ReplyReferences } from "./reply-references.tsx";
import { shortTaskTitle } from "./short-task-title.ts";

const { navigate, items } = vi.hoisted(() => ({ navigate: vi.fn(), items: vi.fn() }));
vi.mock("react-router", async (original) => ({
	...(await original<typeof import("react-router")>()),
	useNavigate: () => navigate,
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useItems: items,
}));

test("one shared lookup for linked tasks, with live status and no guessed result for missing tasks", () => {
	const run: Run = {
		id: "run",
		messageId: "reply",
		conversationId: "chat",
		userMessageId: "ask",
		status: "completed",
		activity: ["报告", "报告", "会议", "旧记录"].map((title) => ({
			label: "安排了事项",
			ref: { kind: "item", id: title, title: `重跑：${title}` },
		})),
	};
	const view = () => (
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<ReplyReferences run={run} />
		</I18nextProvider>
	);
	const update = (state: string) =>
		items.mockReturnValue({
			isSuccess: true,
			data: {
				pages: [
					{
						items: [
							{ id: "报告", state },
							{ id: "会议", state: "failed" },
						],
					},
				],
			},
		});
	update("running");
	const { rerender } = render(view());
	expect(items).toHaveBeenCalledTimes(1);
	expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
		"会议失败",
		"报告进行中",
		"旧记录",
	]);
	update("completed");
	rerender(view());
	fireEvent.click(screen.getByRole("button", { name: /报告.*已完成/ }));
	expect(navigate).toHaveBeenCalledWith(`/tasks/${encodeURIComponent("报告")}`);
});

test("only leading retry labels are shortened", () => {
	expect(shortTaskTitle(" Rerun: 重跑：校对报告（第2版）")).toBe("校对报告（第2版）");
	expect(shortTaskTitle("通知重跑：校对报告")).toBe("通知重跑：校对报告");
	expect(shortTaskTitle("重跑：")).toBe("重跑：");
});

test("urgent tasks stay visible and expanded groups survive live updates only for this reply", () => {
	const i18n = createI18n("zh-CN");
	const view = (states: string[], id = "run") => {
		const tasks = states.map((state, i) => ({ state, source: "subtask", id: String(i + 1) }));
		items.mockReturnValue({ isSuccess: true, data: { pages: [{ items: tasks }] } });
		const run: Run = {
			id,
			messageId: id,
			conversationId: "chat",
			userMessageId: "input",
			status: "completed",
			activity: tasks.map(({ id }) => ({ label: "安排了事项", ref: { kind: "item", id, title: `任务${id}` } })),
		};
		return (
			<I18nextProvider i18n={i18n}>
				<ReplyReferences run={run} />
			</I18nextProvider>
		);
	};
	const initial = [
		"running",
		"running",
		"running",
		"running",
		"completed",
		"completed",
		"cancelled",
		"cancelled",
		"waiting_user",
		"failed",
		"paused",
	];
	const { rerender } = render(view(initial));
	const labels = () => screen.getAllByRole("button").map((b) => b.textContent);
	expect(labels()).toEqual([
		"任务9待办",
		"任务10失败",
		"任务1进行中",
		"任务2进行中",
		"任务3进行中",
		"另有 1 件事进行中",
		"任务11已暂停",
		"已取消 2 件事",
		"已完成 2 件事",
	]);
	fireEvent.click(screen.getByText("另有 1 件事进行中"));
	expect(labels()).toContain("任务4进行中");
	fireEvent.click(screen.getByText("已完成 2 件事"));
	rerender(view(["completed", ...initial.slice(1)]));
	expect(screen.getByText("已完成 3 件事").getAttribute("aria-expanded")).toBe("true");
	expect(labels()).toContain("任务1已完成");
	expect(labels()).not.toContain("任务7已取消");
	rerender(view(["completed", "completed", "completed"], "next"));
	expect(labels()).toEqual(["已完成 3 件事"]);
	fireEvent.click(screen.getByText("已完成 3 件事"));
	fireEvent.click(screen.getByText("任务2"));
	expect(navigate).toHaveBeenCalledWith("/tasks/2");
	fireEvent.click(screen.getByText("已完成 3 件事"));
	expect(labels()).toEqual(["已完成 3 件事"]);
});

test("a plan between two items does not split tasks or truncate its time with its title", () => {
	const open = vi.fn();
	const at = "2026-12-25T01:00:00Z";
	const run: Run = {
		id: "run",
		messageId: "reply",
		conversationId: "chat",
		userMessageId: "ask",
		status: "completed",
		activity: [
			{ label: "task", ref: { kind: "item", id: "1", title: "报告" } },
			{ label: "plan", ref: { kind: "schedule", id: "1", title: "提醒", at } },
			{ label: "task", ref: { kind: "item", id: "2", title: "会议" } },
			{ label: "goal", ref: { kind: "goal", id: "1", title: "目标" } },
		],
	};
	items.mockReturnValue({ isSuccess: false });
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<SidePanelProvider value={{ open, push: vi.fn(), close: vi.fn(), back: vi.fn() }}>
				<ReplyReferences run={run} />
			</SidePanelProvider>
		</I18nextProvider>,
	);
	const buttons = screen.getAllByRole("button");
	expect(buttons.slice(0, 2).map((b) => b.textContent)).toEqual(["报告", "会议"]);
	expect(buttons[2]?.querySelector("time")?.dateTime).toBe(at);
	fireEvent.click(screen.getByText("提醒"));
	fireEvent.click(screen.getByText("目标"));
	expect(open.mock.calls.map(([page]) => page.key)).toEqual(["schedule:1", "goal:1"]);
	fireEvent.click(screen.getByText("报告"));
	expect(navigate).toHaveBeenCalledWith("/tasks/1");
});

test("a long task keeps its full title and latest state when older pages overlap", () => {
	const title = "梳理本月各渠道反馈，按影响范围归纳问题，并整理下周需要跟进的清单";
	const run: Run = {
		id: "run",
		messageId: "reply",
		conversationId: "chat",
		userMessageId: "ask",
		status: "completed",
		activity: [{ label: "安排了事项", ref: { kind: "item", id: "review", title } }],
	};
	items.mockReturnValue({
		isSuccess: true,
		data: {
			pages: [{ items: [{ id: "review", state: "completed" }] }, { items: [{ id: "review", state: "running" }] }],
		},
	});
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<ReplyReferences run={run} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("button").textContent).toBe(`${title}已完成`);
	expect(screen.getByText(title)).not.toHaveClass("truncate");
	fireEvent.click(screen.getByText(title));
	expect(navigate).toHaveBeenCalledWith("/tasks/review");
});
