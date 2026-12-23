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

test.each(["answered", "cancelled"])(
	"a different outcome (%s) updates the card without acknowledging this submission",
	async (state) => {
		const { submit, client } = setup();
		const other = { ...card, questionCard: { state, answers: [{ questionId: "day", optionIds: ["c"] }] } };
		api.answerQuestionCard.mockResolvedValue({ card: other });
		await act(async () => {
			await expect(submit()).rejects.toThrow();
		});
		expect(update).toHaveBeenCalledExactlyOnceWith(client, other);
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
