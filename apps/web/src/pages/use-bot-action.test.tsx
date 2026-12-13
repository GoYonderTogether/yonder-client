// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { Run } from "@yonder/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { ListeningConversationContext } from "../app/pending-recordings.ts";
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
	expect(result.current).toBe("working");
	rerender({ ...activity("running"), status: "typing" });
	expect(result.current).toBe("typing");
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

test.each(["failed", "cancelled"] as const)("no celebration for %s, disconnection or a missing run", (status) => {
	const { result, rerender } = renderHook((props) => useBotAction("chat", props), {
		initialProps: activity("running"),
	});
	rerender(activity(status));
	expect(result.current).toBe("idle");
	rerender(activity("running"));
	rerender({ ...activity("completed"), visible: false });
	rerender(activity("completed"));
	expect(result.current).toBe("idle");
	rerender(activity("running"));
	rerender({ ...activity("completed"), items: [] });
	expect(result.current).toBe("idle");
});
