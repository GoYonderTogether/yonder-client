// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { Run } from "@yonder/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { ListeningConversationContext } from "../features/meetings/pending-recordings.ts";
import { type BotActivity, useBotAction } from "./use-bot-action.ts";

function activity(status: Run["status"]): BotActivity {
	const run = { id: "r", messageId: "m", userMessageId: "u", conversationId: "chat", status };
	return {
		run: status === "running" || status === "queued" ? run : undefined,
		status: undefined,
		items: [{ id: "m", run }],
		visible: true,
	};
}

afterEach(() => vi.useRealTimers());

test("only a live transition to success celebrates, once and briefly", () => {
	vi.useFakeTimers();
	const { result, rerender } = renderHook((props) => useBotAction("chat", props), {
		initialProps: activity("completed"),
	});
	expect(result.current).toBe("idle");
	rerender(activity("queued"));
	expect(result.current).toBe("waiting");
	rerender(activity("running"));
	expect(result.current).toBe("waiting");
	act(() => vi.advanceTimersByTime(2000));
	expect(result.current).toBe("working");
	rerender({ ...activity("running"), status: "typing" });
	expect(result.current).toBe("working");
	rerender(activity("completed"));
	expect(result.current).toBe("done");
	act(() => vi.advanceTimersByTime(1600));
	rerender(activity("completed"));
	expect(result.current).toBe("idle");
});

test("listening takes precedence in the matching conversation only", () => {
	const { result, rerender } = renderHook((id) => useBotAction(id, activity("running")), {
		initialProps: "chat",
		wrapper: ({ children }) => <ListeningConversationContext value="chat">{children}</ListeningConversationContext>,
	});
	expect(result.current).toBe("listening");
	rerender("another");
	expect(result.current).toBe("working");
});

test.each(["failed", "cancelled"] as const)("acknowledge %s only on explicit live events", (status) => {
	vi.useFakeTimers();
	const { result, rerender } = renderHook((props) => useBotAction("chat", props), {
		initialProps: activity("running"),
	});
	rerender(activity(status));
	expect(result.current).toBe(status === "failed" ? "failed" : "paused");
	act(() => vi.advanceTimersByTime(1600));
	expect(result.current).toBe("idle");
	rerender(activity("running"));
	rerender({ ...activity("completed"), visible: false });
	rerender(activity("completed"));
	expect(result.current).toBe("idle");
	rerender(activity("running"));
	rerender({ ...activity("completed"), items: [] });
	expect(result.current).toBe("working");
	act(() => vi.advanceTimersByTime(240));
	expect(result.current).toBe("idle");
});

function step(detail: NonNullable<Run["activity"]>[number]): BotActivity {
	const props = activity("running");
	if (props.run) props.run.activity = [detail];
	return props;
}

test("coalesces rapid changes, keeping the latest gesture without extending the hold", () => {
	vi.useFakeTimers();
	const { result, rerender } = renderHook((props) => useBotAction("chat", props), {
		initialProps: step({ label: "", sources: [{ title: "", url: "" }] }),
	});
	expect(result.current).toBe("search");
	rerender({ ...activity("running"), status: "typing" });
	act(() => vi.advanceTimersByTime(1500));
	rerender(step({ label: "", memorySources: [{ title: "" }] }));
	act(() => vi.advanceTimersByTime(499));
	expect(result.current).toBe("search");
	act(() => vi.advanceTimersByTime(1));
	expect(result.current).toBe("memory");
	rerender({ ...activity("running"), status: "typing" });
	rerender({ ...activity("running"), run: undefined, items: [] });
	act(() => vi.advanceTimersByTime(140));
	expect(result.current).toBe("memory");
	rerender(activity("completed"));
	expect(result.current).toBe("done");
	act(() => vi.advanceTimersByTime(3000));
	expect(result.current).toBe("idle");
});

test("explicit confirmation, changing chats and hiding override the hold", () => {
	vi.useFakeTimers();
	const { result, rerender } = renderHook(({ id, props }) => useBotAction(id, props), {
		initialProps: { id: "chat", props: step({ label: "", ref: { id: "1", kind: "schedule", title: "" } }) },
	});
	expect(result.current).toBe("schedule");
	rerender({ id: "chat", props: { ...activity("running"), status: "typing" } });
	rerender({ id: "other", props: step({ label: "", ref: { id: "1", kind: "goal", title: "" } }) });
	expect(result.current).toBe("organize");
	rerender({
		id: "other",
		props: {
			...activity("running"),
			items: [{ id: "q", questionCard: { state: "waiting", version: 1, questions: [] } }],
		},
	});
	expect(result.current).toBe("confirm");
	rerender({ id: "other", props: { ...activity("running"), visible: false } });
	act(() => vi.advanceTimersByTime(3000));
	expect(result.current).toBe("idle");
});

test("a historical question cannot hide a later step, streaming response or completion", () => {
	vi.useFakeTimers();
	const card = { id: "q", questionCard: { state: "waiting" as const, version: 1, questions: [] } };
	const { result, rerender } = renderHook((props) => useBotAction("chat", props), {
		initialProps: activity("running"),
	});
	rerender({ ...activity("running"), items: [card, { id: "later" }] });
	expect(result.current).toBe("working");
	rerender({ ...activity("running"), items: [card] });
	expect(result.current).toBe("confirm");
	rerender({ ...activity("running"), status: "typing", items: [card] });
	expect(result.current).toBe("typing");
	rerender({ ...activity("completed"), items: [...(activity("completed").items ?? []), card] });
	expect(result.current).toBe("done");
});
