// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { Run } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { SidePanelProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { ReplyReferences } from "./reply-references.tsx";
import { shortTaskTitle } from "./short-task-title.ts";

test("only leading retry labels are shortened", () => {
	expect(shortTaskTitle(" Rerun: 重跑：校对报告（第2版）")).toBe("校对报告（第2版）");
	expect(shortTaskTitle("通知重跑：校对报告")).toBe("通知重跑：校对报告");
	expect(shortTaskTitle("重跑：")).toBe("重跑：");
});

test("only schedules and goals remain visible among task links, with their own titles and times", () => {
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

	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<SidePanelProvider value={{ open, push: vi.fn(), close: vi.fn(), back: vi.fn() }}>
				<ReplyReferences run={run} />
			</SidePanelProvider>
		</I18nextProvider>,
	);
	const buttons = screen.getAllByRole("button");
	expect(buttons).toHaveLength(2);
	expect(buttons[0]?.querySelector("time")?.dateTime).toBe(at);
	fireEvent.click(screen.getByText("提醒"));
	fireEvent.click(screen.getByText("目标"));
	expect(open.mock.calls.map(([page]) => page.key)).toEqual(["schedule:1", "goal:1"]);
	expect(screen.queryByText("报告")).toBeNull();
	expect(screen.queryByText("会议")).toBeNull();
});
