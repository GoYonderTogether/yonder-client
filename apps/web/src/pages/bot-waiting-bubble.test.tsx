// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import type { Run } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { BotWaitingBubble } from "./bot-waiting-bubble.tsx";

const i18n = createI18n("zh-CN");
const run: Run = {
	id: "run",
	conversationId: "conversation",
	messageId: "reply",
	userMessageId: "input",
	status: "running",
	activity: [{ label: "已核对日历", memorySources: [{ title: "private", path: "/hidden" }] }],
};
function view(reply?: Run, activity?: string) {
	return (
		<I18nextProvider i18n={i18n}>
			<BotWaitingBubble run={reply} activity={activity} />
		</I18nextProvider>
	);
}
test("the original three dots follow the live step, the most recent activity, then a plain wait", () => {
	const { container, rerender } = render(view({ ...run, current: { label: "正在读取相册" } }));
	const status = screen.getByRole("status");
	expect(status).toHaveTextContent("正在读取相册");
	rerender(view(run));
	expect(status).toHaveTextContent("已核对日历");
	expect(container.textContent).not.toMatch(/private|hidden/);
	for (const reply of [
		{ ...run, status: "queued" as const },
		{ ...run, activity: [] },
		{ ...run, current: { label: '{"arguments":"private"}' } },
	]) {
		rerender(view(reply));
		expect(status).toHaveTextContent("正在输入");
		expect(status).toHaveClass("sr-only");
	}
	expect(container.querySelectorAll(".bot-waiting-dots i")).toHaveLength(3);
});
test("the task and the reply share one bubble and one status", () => {
	const { container, rerender } = render(view(undefined, "正在核对清单"));
	expect(screen.getByRole("status")).toHaveTextContent("正在核对清单");
	rerender(view(run, "正在核对清单"));
	expect(screen.getByRole("status")).toHaveTextContent("已核对日历");
	expect(container.querySelectorAll("[data-bot-waiting]")).toHaveLength(1);
	expect(container.querySelector("[aria-haspopup]")).toBeNull();
});
test("item-linked activity is ignored without a current step", () => {
	const stale: Run = {
		...run,
		activity: [
			{ label: "已核对日历" },
			{ label: "已派发子任务", ref: { kind: "item", id: "item-1", title: "子任务" } },
		],
	};
	const { rerender } = render(view(stale));
	const status = screen.getByRole("status");
	expect(status).toHaveTextContent("正在输入");
	expect(status).toHaveClass("sr-only");
	rerender(view(stale, "正在核对清单"));
	expect(status).toHaveTextContent("正在核对清单");
	expect(status).not.toHaveClass("sr-only");
	rerender(view({ ...stale, current: { label: "正在汇总结果" } }, "正在核对清单"));
	expect(status).toHaveTextContent("正在汇总结果");
	for (const kind of ["goal", "schedule"] as const) {
		rerender(view({ ...run, activity: [{ label: "已更新目标", ref: { kind, id: "ref-1", title: "引用" } }] }));
		expect(status).toHaveTextContent("已更新目标");
	}
});
