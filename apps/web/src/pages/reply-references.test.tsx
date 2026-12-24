// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { Run } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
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
		"报告进行中",
		"会议失败",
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
