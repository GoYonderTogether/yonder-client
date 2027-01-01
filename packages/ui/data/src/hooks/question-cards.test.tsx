// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { useQuestionCardAction } from "./question-cards.ts";

const api = vi.hoisted(() => ({ me: vi.fn(), answerQuestionCard: vi.fn(), questionCard: vi.fn() }));
const guard = vi.hoisted(() => vi.fn());
vi.mock("../query/provider.tsx", () => ({
	useData: () => ({ api, client: { accessToken: "synthetic", captureSession: () => guard } }),
}));
const update = vi.hoisted(() => vi.fn());
vi.mock("../realtime/message-cache.ts", () => ({ updateMessage: update }));

afterEach(() => {
	onlineManager.setOnline(true);
	vi.resetAllMocks();
});

const input = {
	action: "answer" as const,
	version: 1,
	clientNonce: "try",
	answers: [{ questionId: "day", optionIds: ["b", "a"] }],
};
const card = {
	id: "q1",
	conversationId: "conv",
	questionCard: {
		state: "answered",
		answers: [{ questionId: "day", optionIds: ["a", "b"] }],
		answerMessageId: "reply",
	},
};

function setup() {
	api.me.mockResolvedValue({ member: { id: "owner" } });
	const client = new QueryClient();
	client.setQueryData(keys.me(), { member: { id: "owner" } });
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	const { result } = renderHook(() => useQuestionCardAction("q1", "conv", "owner"), { wrapper });
	return { client, submit: () => result.current.mutateAsync(input) };
}

test("lost receipt reads only the original question and compares normalized answers", async () => {
	const { submit, client } = setup();
	api.answerQuestionCard.mockRejectedValue(new Error("lost"));
	api.questionCard.mockResolvedValue(card);
	await act(async () => {
		await expect(submit()).resolves.toEqual({ card });
	});
	expect(api.answerQuestionCard).toHaveBeenCalledExactlyOnceWith("q1", input, { retried: true });
	expect(api.questionCard).toHaveBeenCalledExactlyOnceWith("q1");
	expect(update).toHaveBeenCalledExactlyOnceWith(client, card);
});

test("a confirmed answer refreshes its own task, bot and primary activity without a socket event", async () => {
	const { submit, client } = setup();
	const question = { ...card, senderKind: "bot", senderId: "assistant" };
	api.me.mockResolvedValue({ member: { id: "owner" }, bot: { id: "main" } });
	api.answerQuestionCard.mockResolvedValue({ card: question });
	const detail = { id: "group", executions: [{ id: "run", relatedMessages: [question] }] };
	client.setQueryData(keys.items.detail("run"), detail);
	const affected = [
		keys.botStatus.view("main", null, "today"),
		keys.botStatus.view("assistant", null, "today"),
		keys.botStatus.view("assistant", "conv", "today"),
		keys.items.activeSubtasks("assistant"),
		keys.items.list("assistant"),
		keys.items.list(null),
		keys.items.detail("conv"),
	];
	const other = [
		keys.botStatus.view("elsewhere", null, "today"),
		keys.botStatus.view("assistant", "group-chat", "today"),
		[...keys.botStatus.view("main", null, "today"), "history", "cursor"],
		keys.items.detail("different"),
		keys.items.session("run"),
		keys.items.list("other"),
	];
	for (const key of [...affected, ...other]) client.setQueryData(key, { id: "different", conversationId: "conv" });
	await act(async () => {
		await submit();
	});
	for (const key of [...affected, keys.items.detail("run")])
		expect(client.getQueryState(key)?.isInvalidated).toBe(true);
	for (const key of other) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
	expect(client.getQueryData(keys.items.detail("run"))).toEqual(detail);
});

test.each(["answered", "cancelled"])(
	"a different outcome (%s) updates the card without acknowledging this submission",
	async (state) => {
		const { submit, client } = setup();
		const view = keys.botStatus.view("main", null, "today");
		client.setQueryData(view, { pending: [{ conversationId: card.conversationId, messageId: card.id }] });
		const other = { ...card, questionCard: { state, answers: [{ questionId: "day", optionIds: ["c"] }] } };
		api.answerQuestionCard.mockResolvedValue({ card: other });
		await act(async () => {
			await expect(submit()).rejects.toThrow();
		});
		expect(update).toHaveBeenCalledExactlyOnceWith(client, other);
		expect(client.getQueryState(view)?.isInvalidated).toBe(false);
	},
);

test("a different question cannot confirm or overwrite this one", async () => {
	const { submit } = setup();
	api.answerQuestionCard.mockResolvedValue({ card: { ...card, id: "q2" } });
	await act(async () => {
		await expect(submit()).rejects.toThrow();
	});
	expect(update).not.toHaveBeenCalled();
});

test("a session change blocks the follow-up GET even before the member cache changes", async () => {
	const { submit } = setup();
	api.answerQuestionCard.mockImplementation(() => {
		guard.mockImplementation(() => {
			throw new Error("session changed");
		});
		throw new Error("lost");
	});
	await act(async () => {
		await expect(submit()).rejects.toThrow();
	});
	expect(api.questionCard).not.toHaveBeenCalled();
	expect(update).not.toHaveBeenCalled();
});

test("offline submissions are rejected immediately, never parked until reconnect", async () => {
	const { submit, client } = setup();
	onlineManager.setOnline(false);
	await act(async () => {
		await expect(submit()).rejects.toThrow();
	});
	onlineManager.setOnline(true);
	await client.resumePausedMutations();
	expect(api.answerQuestionCard).not.toHaveBeenCalled();
	expect(api.questionCard).not.toHaveBeenCalled();
});

test("stale cached member cannot authorize an answer after cookie rotation", async () => {
	const { submit } = setup();
	api.me.mockResolvedValue({ member: { id: "other" } });
	await act(async () => {
		await expect(submit()).rejects.toThrow("session_changed");
	});
	expect(api.answerQuestionCard).not.toHaveBeenCalled();
	expect(api.questionCard).not.toHaveBeenCalled();
});

test("a disconnect while checking the account cancels that tap even after reconnect", async () => {
	const { submit } = setup();
	api.me.mockImplementation(async () => {
		onlineManager.setOnline(false);
		onlineManager.setOnline(true);
		return { member: { id: "owner" } };
	});
	await act(async () => {
		await expect(submit()).rejects.toThrow("offline");
	});
	expect(api.answerQuestionCard).not.toHaveBeenCalled();
});
