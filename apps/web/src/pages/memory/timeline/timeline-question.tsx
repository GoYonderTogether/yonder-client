import { emptyQuestionDraftAnswer, type QuestionDraftAnswer } from "@yonder/chat-model";
import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import type { AnswerMemoryQuestionRequest, MemoryQuestion } from "@yonder/protocol";
import { Button, InlineError } from "@yonder/ui-components";
import { useMemoryActions } from "@yonder/ui-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CardReceipt, QuestionCardFields } from "../../question-card-fields.tsx";

function reply(question: MemoryQuestion, draft: QuestionDraftAnswer): AnswerMemoryQuestionRequest | null {
	const selected = question.options.filter(({ id }) => draft.optionIds.includes(id));
	if (question.kind !== "participants") {
		if (draft.custom) return draft.text.trim() ? { text: draft.text.trim() } : null;
		return selected[0] ? { optionId: selected[0].id } : null;
	}
	const names =
		draft.custom || !question.options.length
			? draft.text
					.split(/[、,，;；\n]+/u)
					.map((s) => s.trim())
					.filter(Boolean)
			: [];
	if (draft.custom && !names.length) return null;
	const text = [...new Set([...selected.map(({ label }) => label.trim()), ...names])].join("、");
	return text ? { text } : null;
}

export function QuestionRow({ entryId, question }: { entryId: string; question: MemoryQuestion }) {
	const { t } = useTranslation();
	const { answer } = useMemoryActions();
	const [draft, setDraft] = useState(emptyQuestionDraftAnswer);
	const [later, setLater] = useState(false);
	const participants = question.kind === "participants";
	const className = participants ? "tl-participants" : undefined;
	if (question.answer) {
		const chosen =
			question.options.find((option) => option.id === question.answer?.optionId)?.label ?? question.answer.text;
		const title = participants ? t("memory.participantsConfirmed") : question.prompt;
		return (
			<InteractionCard as="div" className={className} label={title} title={title}>
				<div className="interaction-card-result">
					<CardReceipt label={chosen ?? ""} clamp={false} />
				</div>
			</InteractionCard>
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
	return (
		<InteractionCard as="div" className={className} label={question.prompt} title={question.prompt}>
			{question.guess ? (
				<p className="tl-question-guess">{t("memory.questionGuess", { guess: question.guess })}</p>
			) : null}
			<QuestionCardFields
				question={{
					id: question.id,
					question: question.prompt,
					kind: participants ? (question.options.length ? "multiple" : "text") : "single",
					options: question.options,
					allowCustom: true,
				}}
				customLabel={t(participants ? "memory.addNames" : "memory.questionSayIt")}
				placeholder={participants ? t("memory.participantNamesHint") : undefined}
				attachments={[]}
				answer={draft}
				disabled={answer.isPending}
				change={setDraft}
			/>
			{answer.isError && answer.variables?.id === entryId ? (
				<InlineError>{t("memory.questionAnswerFailed")}</InlineError>
			) : null}
			<InteractionCardActions as="div">
				{participants ? (
					<Button variant="ghost" disabled={answer.isPending} onClick={() => setLater(true)}>
						{t("memory.notSureYet")}
					</Button>
				) : null}
				<Button
					variant="primary"
					loading={answer.isPending}
					disabled={!input}
					onClick={() => input && answer.mutate({ id: entryId, answer: input })}
				>
					{t(participants ? "memory.confirmParticipants" : "questionCards.reply")}
				</Button>
			</InteractionCardActions>
		</InteractionCard>
	);
}
