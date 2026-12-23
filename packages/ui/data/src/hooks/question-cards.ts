import { onlineManager, useMutation, useQueryClient } from "@tanstack/react-query";
import type { MeResponse, QuestionCard, QuestionCardAction, QuestionCardActionResponse } from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import { useApi, useData } from "../query/provider.tsx";
import { updateMessage } from "../realtime/message-cache.ts";
import { chatCacheGeneration } from "../storage/chat-cache.ts";

const online = () => onlineManager.isOnline() && globalThis.navigator?.onLine !== false;

function matches(card: QuestionCard, input: QuestionCardAction) {
	if (input.action === "skip") return card.state === "skipped";
	if (card.state !== "answered" || card.answers?.length !== input.answers.length) return false;
	return input.answers.every((answer) => {
		const saved = card.answers?.find((item) => item.questionId === answer.questionId);
		if (!saved || (saved.text ?? "") !== (answer.text?.trim() ?? "")) return false;
		const ids = saved.optionIds ?? [];
		return ids.length === (answer.optionIds?.length ?? 0) && ids.every((id) => answer.optionIds?.includes(id));
	});
}

export function useQuestionCardAction(cardId: string, conversationId: string, personId: string | undefined) {
	const { api, client: transport } = useData();
	const client = useQueryClient();
	const session = transport.captureSession();
	const generation = chatCacheGeneration();
	function checkOwner(token: string | null) {
		session();
		if (
			!token ||
			transport.accessToken !== token ||
			!personId ||
			generation !== chatCacheGeneration() ||
			client.getQueryData<MeResponse>(keys.me())?.member.id !== personId
		)
			throw new Error("session_changed");
	}
	const queryKey = keys.messages.latest(conversationId);
	return useMutation({
		// Never let the mutation queue or a refreshed login resubmit a choice.
		networkMode: "always",
		retry: false,
		mutationKey: ["question", personId, conversationId, cardId, generation],
		mutationFn: async (input: QuestionCardAction) => {
			const token = transport.accessToken;
			checkOwner(token);
			if (!online()) throw new Error("offline");
			// The cached member may still describe the previous refresh cookie.
			let interrupted = false;
			const unsubscribe = onlineManager.subscribe((online) => {
				if (!online) interrupted = true;
			});
			const me = await api.me().finally(unsubscribe);
			checkOwner(token);
			if (me.member.id !== personId) throw new Error("session_changed");
			if (interrupted || !online()) throw new Error("offline");
			let result: QuestionCardActionResponse;
			try {
				result =
					input.action === "answer"
						? await api.answerQuestionCard(cardId, input, { retried: true })
						: await api.skipQuestionCard(cardId, input, { retried: true });
			} catch (error) {
				checkOwner(token);
				const card = await api.questionCard(cardId).catch(() => null);
				if (!card) throw error;
				result = { card };
			}
			checkOwner(token);
			const { card, message } = result;
			const question = card.questionCard;
			if (card.id !== cardId || card.conversationId !== conversationId || !question)
				throw new Error("question_mismatch");
			await client.cancelQueries({ queryKey, exact: true });
			checkOwner(token);
			updateMessage(client, card);
			if (
				message &&
				message.id === question.answerMessageId &&
				message.conversationId === conversationId &&
				message.senderId === personId
			)
				updateMessage(client, message);
			else if (question.answerMessageId) void client.invalidateQueries({ queryKey, exact: true });
			void client.invalidateQueries({ queryKey: keys.conversations.list() });
			if (!matches(question, input)) throw new Error("question_unconfirmed");
			return result;
		},
	});
}

export function useQuestionCardLocalHandoff(cardId: string) {
	const api = useApi();
	return useMutation({
		mutationFn: () => api.handoffLocalQuestionCard(cardId),
	});
}
