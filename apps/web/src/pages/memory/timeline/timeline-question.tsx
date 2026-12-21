import { emptyQuestionDraftAnswer, type QuestionDraftAnswer } from "@yonder/chat-model";
import { InteractionCardActions } from "@yonder/chat-presentation";
import type { AnswerMemoryQuestionRequest, MemoryQuestion, QuestionPrompt } from "@yonder/protocol";
import { Button, InlineError } from "@yonder/ui-components";
import { useMemoryActions } from "@yonder/ui-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CardReceipt, QuestionCardFields, QuestionFrame } from "../../question-card-fields.tsx";

const answerLimit = 400;

function reply(question: MemoryQuestion, draft: QuestionDraftAnswer): AnswerMemoryQuestionRequest | null {
	const selected = question.options.filter(({ id }) => draft.optionIds.includes(id));
	const writing = draft.custom || !question.options.length;
	const words = writing ? draft.text.trim() : "";
	if (writing && !words) return null;
	if (question.kind !== "participants") {
		if (words) return { text: words };
		return selected[0] ? { optionId: selected[0].id } : null;
	}
	// A typed explanation may correct the transcript or describe who was absent.
	const names = selected.map(({ label }) => label.trim());
	const text = [names.join("、"), names.includes(words) ? "" : words].filter(Boolean).join("\n");
	return text ? { text } : null;
}

export function QuestionRow({ entryId, question }: { entryId: string; question: MemoryQuestion }) {
	const { t } = useTranslation();
	const { answer } = useMemoryActions();
	const [draft, setDraft] = useState(emptyQuestionDraftAnswer);
	const [later, setLater] = useState(false);
	const participants = question.kind === "participants";
	const prompt: QuestionPrompt = {
		id: question.id,
		question: question.prompt,
		kind: !question.options.length ? "text" : participants ? "multiple" : "single",
		options: question.options,
		...(question.guess ? { description: t("memory.questionGuess", { guess: question.guess }) } : {}),
	};
	if (question.answer) {
		const chosen =
			question.options.find((option) => option.id === question.answer?.optionId)?.label ?? question.answer.text;
		return (
			<QuestionFrame question={prompt} settled>
				<CardReceipt label={chosen ?? ""} />
			</QuestionFrame>
		);
	}
	if (participants && later) {
		return (
			<Button size="sm" variant="link" onClick={() => setLater(false)}>
				{t("memory.addParticipants")}
			</Button>
		);
	}
	const input = reply(question, draft);
	const tooLong = Array.from(input?.text ?? "").length > answerLimit;
	return (
		<QuestionFrame question={prompt} settled={false}>
			<QuestionCardFields
				question={prompt}
				placeholder={participants ? t("memory.participantNamesHint") : undefined}
				answer={draft}
				disabled={answer.isPending}
				change={setDraft}
			/>
			{tooLong ? (
				<InlineError>{t("memory.questionTooLong", { limit: answerLimit })}</InlineError>
			) : answer.isError && answer.variables?.id === entryId ? (
				<InlineError>{t("memory.questionAnswerFailed")}</InlineError>
			) : null}
			<InteractionCardActions as="div">
				{participants ? (
					<Button variant="secondary" disabled={answer.isPending} onClick={() => setLater(true)}>
						{t("memory.notSureYet")}
					</Button>
				) : null}
				<Button
					variant="primary"
					loading={answer.isPending}
					disabled={!input || tooLong}
					onClick={() => input && !tooLong && answer.mutate({ id: entryId, answer: input })}
				>
					{t(participants ? "memory.confirmParticipants" : "questionCards.reply")}
				</Button>
			</InteractionCardActions>
		</QuestionFrame>
	);
}
