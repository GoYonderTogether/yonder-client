// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { type LocalTask, localTaskHistoryFor } from "./local-task-history.ts";
import { localTaskResult, useLocalTaskResult } from "./local-task-result.ts";

import { sendLocalTask } from "./local-task-run.ts";

const native = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: native }));
vi.mock("./device-model-runtime.tsx", () => ({ waitForDeviceModelScope: async () => {} }));
vi.mock("./chatgpt-provider-native.ts", () => ({ notifyChatGptProviderChanged: vi.fn() }));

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

beforeEach(() => {
	post.mockReset();
});

const task: LocalTask = {
	id: "local-task",
	title: "local title",
	choiceId: "private account",
	modelName: "new model",
	effort: null,
	messages: [
		{ id: "a", role: "user", content: `A${"🐾".repeat(10_000)}Z` },
		{ id: "b", role: "assistant", content: "old draft" },
		{ id: "c", role: "user", content: "revised" },
		{ id: "d", role: "assistant", content: `B${"🪴".repeat(25_000)}Y`, completedWith: "original model" },
	],
};

test("only the latest completed reply follows the owner, with bounded Unicode and its original model", () => {
	const body = localTaskResult(context, task);
	expect(body).toMatchObject({ turn: 4, model: "original model", latestRequest: "revised" });
	expect(body?.originalLengths).toEqual({ request: 10_002, result: 25_002 });
	expect(body?.request).toMatch(/^A🐾+\n\[…omitted…\]\n🐾+Z$/u);
	expect(body?.result).toMatch(/^B🪴+\n\[…omitted…\]\n🪴+Y$/u);
	expect(Array.from(body?.request ?? "")).toHaveLength(4_000);
	expect(Array.from(body?.result ?? "")).toHaveLength(20_000);

	expect(localTaskResult(context, { ...task, messages: task.messages.slice(0, 2) })).toBeUndefined();
});

test("only shortened fields carry original lengths, including the latest correction and model", () => {
	const body = localTaskResult(context, {
		...task,
		shareWithBot: true,
		messages: [
			{ id: "a", role: "user", content: "🐾".repeat(4_000) },
			{ id: "c", role: "user", content: "🐾".repeat(4_001) },
			{ id: "d", role: "assistant", content: "🪴".repeat(20_000), completedWith: "🐾".repeat(201) },
		],
	});
	expect(body?.originalLengths).toEqual({ model: 201, latestRequest: 4_001 });
	expect(Array.from(body?.model ?? "")).toHaveLength(200);
	expect(Array.from(body?.latestRequest ?? "")).toHaveLength(4_000);
	expect(body?.result).toBe("🪴".repeat(20_000));
});

test("an explicit opt-out in a v1 desktop transcript survives a follow-up and blocks handoff and retry", async () => {
	const id = "local-opt-out";
	const key = `yonder.desktop.local-tasks.v1:${JSON.stringify([context.ownerId, context.deviceId])}`;
	localStorage.setItem(key, JSON.stringify([{ ...task, id, shareWithBot: false }]));
	const history = localTaskHistoryFor(context.ownerId, context.deviceId);
	const viewer = renderHook(() => useLocalTaskResult(context, history, id));
	await viewer.result.current.share("d");
	history.update(
		id,
		(current) =>
			current && {
				...current,
				messages: [
					...current.messages,
					{ id: "e", role: "user", content: "follow-up" },
					{ id: "f", role: "assistant", content: "still private", completedWith: "model" },
				],
			},
	);
	await viewer.result.current.share("f", id);
	expect(post).not.toHaveBeenCalled();
	expect(history.snapshot()[0]?.shareWithBot).toBe(false);
	expect(history.snapshot()[0]?.messages.at(-1)?.shared).toBeUndefined();
	localStorage.removeItem(key);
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

test("a new task hands in the first completed reply, never the rest of the device history", async () => {
	const draft: LocalTask = { ...task, id: "local-new", effort: "medium", messages: [] };
	const history = localTaskHistoryFor(context.ownerId, context.deviceId);
	history.update(task.id, () => task);
	const model = {
		id: draft.choiceId,
		name: "selected",
		usable: true,
		source: "local" as const,
		accountId: "local-only",
		modelId: "example",
		nativeEfforts: { medium: "medium" },
	};
	native.mockResolvedValueOnce({ text: "new result" });
	const pending = sendLocalTask(context, history, draft.id, "actual request", model, () => {}, draft);
	expect(history.snapshot()[0]?.messages).toMatchObject([{ role: "user", content: "actual request" }]);
	const resultId = await pending;
	if (!resultId) throw new Error("missing reply");
	expect(native).toHaveBeenCalledWith(
		"chatgpt_provider_run",
		expect.objectContaining({ request: expect.objectContaining({ effort: "medium", model: "example" }) }),
	);
	expect(history.snapshot()[0]?.updatedAt).toBeTruthy();
	const { result } = renderHook(() => useLocalTaskResult(context, history));
	expect(post).not.toHaveBeenCalled();
	post.mockResolvedValueOnce({ ok: true });
	await act(async () => {
		await result.current.share(resultId, draft.id);
	});
	expect(post).toHaveBeenCalledWith({
		...context,
		taskId: "local-new",
		resultId,
		turn: 2,
		model: "selected",
		request: "actual request",
		result: "new result",
		originalLengths: {},
	});
	expect(history.snapshot()[0]?.messages.at(-1)?.shared).toBe(true);
	expect(history.snapshot()[1]).toEqual(task);
	await act(async () => {
		await result.current.share(resultId, draft.id);
	});
	expect(post).toHaveBeenCalledTimes(1);
});

test("a resumed task retries a failed handoff without resending older replies", async () => {
	const history = { snapshot: () => [task], update: vi.fn() };
	const { result } = renderHook(() => useLocalTaskResult(context, history, task.id));
	post.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ ok: true });
	await act(async () => {
		await result.current.share("b");
		await result.current.share("d");
	});
	expect(post).toHaveBeenCalledTimes(1);
	expect(history.update).not.toHaveBeenCalled();
	await act(async () => {
		await result.current.share("d");
	});
	expect(post).toHaveBeenCalledTimes(2);
	expect(history.update).toHaveBeenCalledTimes(1);
});

test("the task viewer sees the new composer handoff in flight and does not post twice", async () => {
	const history = { snapshot: () => [task], update: vi.fn() };
	const composer = renderHook(() => useLocalTaskResult(context, history));
	let resolve!: (value: { ok: boolean }) => void;
	post.mockReturnValueOnce(
		new Promise((done) => {
			resolve = done;
		}),
	);
	const sent = composer.result.current.share("d", task.id);
	composer.unmount();
	const viewer = renderHook(() => useLocalTaskResult(context, history, task.id));
	expect(viewer.result.current.sending).toBe("d");
	await viewer.result.current.share("d");
	expect(post).toHaveBeenCalledTimes(1);
	await act(async () => {
		resolve({ ok: true });
		await sent;
	});
	expect(viewer.result.current.sending).toBeUndefined();
	expect(history.update).toHaveBeenCalledTimes(1);
});
