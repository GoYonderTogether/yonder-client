import type { AnswerMemoryQuestionRequest, MemoryQuestion } from "@yonder/protocol";
import { useMemoryActions } from "@yonder/ui-data";

/**
 * Sending the owner's answer to one entry's question. The success path refreshes the days list (the
 * entry comes back with its question answered, so the card keeps the choice), so this only carries
 * the pending and failed states the row draws.
 */
export function useQuestionAnswer(entryId: string, question: MemoryQuestion) {
	const { answer } = useMemoryActions();
	return {
		isPending: answer.isPending,
		isError: answer.isError && answer.variables?.id === entryId,
		submit: (input: AnswerMemoryQuestionRequest) => {
			if (question.answer) return;
			answer.mutate({ id: entryId, answer: input });
		},
	};
}
