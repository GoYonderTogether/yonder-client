// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";
import type { LocalChatGptChoice } from "./local-chatgpt-choices.ts";
import { type LocalMessage, type LocalTask, localTaskHistoryFor } from "./local-task-history.ts";
import { clearLocalTaskActivity, sendLocalTask, stopLocalTask } from "./local-task-run.ts";

const native = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: native }));
vi.mock("./device-model-runtime.tsx", () => ({ waitForDeviceModelScope: async () => {} }));
vi.mock("./chatgpt-provider-native.ts", () => ({ notifyChatGptProviderChanged: vi.fn() }));
vi.mock("./local-files.ts", () => ({}));

const context = { ownerId: "owner", sessionId: "session", deviceId: "device" };
const choice: LocalChatGptChoice = {
	id: "local:account:model",
	name: "GPT Local",
	source: "local",
	usable: true,
	accountId: "account",
	modelId: "model",
	nativeEfforts: {},
};
const task: LocalTask = {
	id: "local-task",
	title: "planning",
	choiceId: choice.id,
	modelName: choice.name,
	effort: null,
	messages: [],
};
const history = localTaskHistoryFor(context.ownerId, context.deviceId);
const accepted = vi.fn();
const send = (prompt: string) => sendLocalTask(context, history, task.id, prompt, choice, accepted);
const read = () => history.snapshot()[0]?.messages;
const input = (index = 0): Pick<LocalMessage, "role" | "content">[] => native.mock.calls[index]?.[1].request.messages;
function seed(messages: LocalMessage[]) {
	history.update(task.id, () => ({ ...task, messages }));
}

beforeEach(() => {
	native.mockReset().mockResolvedValue({ text: "done" });
	accepted.mockClear();
	clearLocalTaskActivity(context, task.id);
	seed([]);
});

test.each([
	["network_error", "interrupted"],
	["upstream_rejected", "interrupted"],
	["timeout", "interrupted"],
	["invalid_response", "interrupted"],
	["output_limit", "limit"],
] as const)(
	"keeps only safe deltas on %s, including after restart, without sharing or replay",
	async (error, reason) => {
		native.mockImplementationOnce(async (_, { onDelta }) => {
			onDelta.onmessage("已显示");
			onDelta.onmessage("的开头");
			throw error;
		});
		await expect(send("原始目标")).resolves.toBeUndefined();
		expect(native).toHaveBeenCalledTimes(1);
		const reloaded = localTaskHistoryFor(context.ownerId, context.deviceId).snapshot()[0];
		expect(reloaded?.messages.at(-1)).toEqual({
			id: expect.any(String),
			role: "assistant",
			content: "已显示的开头",
			incomplete: reason,
		});
		const result = await send("继续");
		expect(result).toBeTruthy();
		expect(input(1)).toEqual([
			{ role: "user", content: "原始目标" },
			{ role: "assistant", content: "[Incomplete response]\n已显示的开头" },
			{ role: "user", content: "继续" },
		]);
		expect(read()?.at(-1)).toEqual({ id: result, role: "assistant", content: "done", completedWith: choice.name });
	},
);

test("a rejected call without any delta cannot persist error data or fabricate an answer", async () => {
	native.mockRejectedValueOnce({ text: "private provider error" });
	await expect(send("request")).resolves.toBeUndefined();
	expect(read()).toEqual([{ role: "user", id: expect.any(String), content: "request" }]);
	expect(native).toHaveBeenCalledTimes(1);
});

test("manual stop wins against late success and ignores any buffered delta", async () => {
	let finish!: () => void;
	native
		.mockImplementationOnce(
			(_, { onDelta }) =>
				new Promise((resolve) => {
					onDelta.onmessage("seen");
					finish = () => {
						onDelta.onmessage("stale");
						resolve({ text: "late answer" });
					};
				}),
		)
		.mockResolvedValueOnce(true);
	const running = send("draft");
	await vi.waitFor(() => expect(native).toHaveBeenCalledOnce());
	await stopLocalTask(context, task.id);
	finish();
	await expect(running).resolves.toBeUndefined();
	expect(read()?.at(-1)).toEqual({ id: expect.any(String), role: "assistant", content: "seen", incomplete: "stopped" });
});

test("a 200 KiB reply leaves room for goal, revision, and UTF-8 text at both ends", async () => {
	const huge = `开头${"🪴".repeat(50 * 1024)}尾部`;
	seed([
		{ id: "a", role: "user", content: "按季节整理种植计划" },
		{ id: "b", role: "assistant", content: "old reply", completedWith: "old" },
		{ id: "c", role: "user", content: "只要春天" },
		{ id: "d", role: "assistant", content: huge, incomplete: "limit" },
	]);
	await send("继续");
	const messages = input();
	expect(messages[0]?.content).toMatch(/^按季节整理种植计划/);
	expect(messages.at(-3)?.content).toBe("只要春天");
	expect(messages.at(-2)?.content).toMatch(/^\[Incomplete response\]\n开头🪴+\n\[…omitted…\]\n🪴+尾部$/u);
	expect(messages.at(-1)).toEqual({ role: "user", content: "继续" });
	const bytes = messages.reduce((total, { content }) => total + new TextEncoder().encode(content).length, 0);
	expect(bytes).toBeLessThanOrEqual(192 * 1024);
	expect(bytes).toBeGreaterThan(190 * 1024);
	expect(read()?.[3]?.content).toBe(huge);
});

test("a long conversation retains the goal and latest turn, and flags a legacy draft", async () => {
	seed([
		{ id: "start", role: "user", content: "original" },
		...Array.from({ length: 70 }, (_, i) => ({ id: String(i), role: "user" as const, content: `update ${i}` })),
		{ id: "draft", role: "assistant", content: "older text" },
	]);
	await send("continue");
	expect(input()).toHaveLength(64);
	expect(input()[0]).toEqual({ role: "user", content: "original\n[…omitted…]\n" });
	expect(input().slice(-3)).toEqual([
		{ role: "user", content: "update 69" },
		{ role: "assistant", content: "[Incomplete response]\nolder text" },
		{ role: "user", content: "continue" },
	]);
});

test("the current prompt fits the native budget exactly or stays in the editor", async () => {
	const prompt = "问".repeat(64 * 1024);
	await send(prompt);
	expect(input()).toEqual([{ role: "user", content: prompt }]);
	await send(`${prompt}!`);
	expect(accepted).toHaveBeenCalledTimes(1);
	expect(native).toHaveBeenCalledTimes(1);
	expect(read()).toHaveLength(2);
});

test("a stale model choice cannot send a task to another account", async () => {
	await sendLocalTask(
		context,
		history,
		task.id,
		"new message",
		{ ...choice, id: "local:other:model", accountId: "other" },
		accepted,
	);
	expect(read()).toEqual([]);
	expect(accepted).not.toHaveBeenCalled();
	expect(native).not.toHaveBeenCalled();
});
