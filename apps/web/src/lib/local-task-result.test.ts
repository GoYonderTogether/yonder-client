// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { LocalTask } from "./local-task-history.ts";
import { localTaskResult, useLocalTaskResult } from "./local-task-result.ts";

const context = { ownerId: "owner", sessionId: "session", deviceId: "device" };
const active = { ...context };
const post = vi.fn();
vi.mock("@yonder/ui-data", () => ({
	keys: { me: () => "me", sessions: () => "sessions" },
	useApi: () => ({ shareLocalTaskResult: post }),
	useSessionStore: { getState: () => ({ status: "signed-in" }) },
	useDataQueryClient: () => ({
		getQueryData: (key: string) =>
			key === "me"
				? { member: { id: active.ownerId } }
				: { items: [{ id: active.sessionId, deviceId: active.deviceId, current: true }] },
	}),
}));

const task: LocalTask = {
	id: "local-task",
	title: "local title",
	choiceId: "private account",
	modelName: "new model",
	effort: null,
	shareWithBot: true,
	messages: [
		{ id: "a", role: "user", content: `A${"🐾".repeat(10_000)}Z` },
		{ id: "b", role: "assistant", content: "old draft" },
		{ id: "c", role: "user", content: "revised" },
		{ id: "d", role: "assistant", content: `B${"🪴".repeat(25_000)}Y`, completedWith: "original model" },
	],
};

test("only a confirmed full reply can be shared, with bounded Unicode and its original model", () => {
	const body = localTaskResult(context, task);
	expect(body).toMatchObject({ turn: 4, model: "original model", latestRequest: "revised" });
	expect(body?.request).toMatch(/^A🐾+\n\[…omitted…\]\n🐾+Z$/u);
	expect(body?.result).toMatch(/^B🪴+\n\[…omitted…\]\n🪴+Y$/u);
	expect(Array.from(body?.request ?? "")).toHaveLength(4_000);
	expect(Array.from(body?.result ?? "")).toHaveLength(20_000);
	expect(localTaskResult(context, { ...task, shareWithBot: false })).toBeUndefined();
	expect(localTaskResult(context, { ...task, messages: task.messages.slice(0, 2) })).toBeUndefined();
});

test.each(["ownerId", "sessionId", "deviceId"] as const)(
	"a changed %s cannot receive an earlier reply",
	async (key) => {
		const history = { snapshot: () => [task], update: vi.fn() };
		const { result } = renderHook(() => useLocalTaskResult(context, history, task.id));
		active[key] = "changed";
		try {
			await result.current.share("d");
			expect(post).not.toHaveBeenCalled();
		} finally {
			active[key] = context[key];
		}
	},
);
