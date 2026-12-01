import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import type { MemoryQuestion } from "@yonder/protocol";
import { Button, InlineError } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuestionAnswer } from "./use-memory-question.ts";

/**
 * The Bot's own question on the timeline (§4.3): one prompt, its guess, then the options the evidence
 * holds, plus 我来说 which opens a text field. After the owner answers, the chosen option stays and the
 * buttons go away, exactly as a chat question card settles. The drawing is the chat card's own
 * (`interaction-card-*`), so the two never drift apart.
 */
export function QuestionRow({ entryId, question }: { entryId: string; question: MemoryQuestion }) {
	const { t } = useTranslation();
	const id = useId();
	const answer = useQuestionAnswer(entryId, question);
	const [choice, setChoice] = useState<string | null>(null);
	const [custom, setCustom] = useState(false);
	const [text, setText] = useState("");
	if (question.answer) {
		const chosen = question.answer.optionId
			? (question.options.find((option) => option.id === question.answer?.optionId)?.label ?? question.answer.text)
			: question.answer.text;
		return (
			<InteractionCard as="div" label={question.prompt} title={question.prompt}>
				<div className="interaction-card-result">
					<div className="interaction-card-answer">
						<Check
							aria-hidden
							className="interaction-card-answer-icon"
							size={ICON_SIZE.sm}
							strokeWidth={ICON_STROKE.selected}
						/>
						<span>{chosen}</span>
					</div>
				</div>
			</InteractionCard>
		);
	}
	const ready = choice !== null || (custom && text.trim().length > 0);
	return (
		<InteractionCard as="div" label={question.prompt} title={question.prompt}>
			{question.guess ? (
				<p className="tl-question-guess">{t("memory.questionGuess", { guess: question.guess })}</p>
			) : null}
			<fieldset className="interaction-card-choices" aria-label={question.prompt} disabled={answer.isPending}>
				{question.options.map((option) => (
					<label
						key={option.id}
						className={`interaction-card-choice${choice === option.id && !custom ? " interaction-card-choice-selected" : ""}`}
					>
						<input
							type="radio"
							name={id}
							checked={choice === option.id && !custom}
							className="mt-[var(--spacing-1)] shrink-0 accent-[var(--color-accent)]"
							onChange={() => {
								setChoice(option.id);
								setCustom(false);
							}}
						/>
						<span className="message-option-choice">
							<span>{option.label}</span>
						</span>
					</label>
				))}
				<label className={`interaction-card-choice${custom ? " interaction-card-choice-selected" : ""}`}>
					<input
						type="radio"
						name={id}
						checked={custom}
						className="mt-[var(--spacing-1)] shrink-0 accent-[var(--color-accent)]"
						onChange={() => {
							setCustom(true);
							setChoice(null);
						}}
					/>
					{t("memory.questionSayIt")}
				</label>
			</fieldset>
			{custom ? (
				<textarea
					aria-label={t("memory.questionSayIt")}
					className="interaction-card-field resize-y"
					rows={2}
					value={text}
					disabled={answer.isPending}
					onChange={(event) => setText(event.currentTarget.value)}
				/>
			) : null}
			{answer.isError ? <InlineError>{t("memory.questionAnswerFailed")}</InlineError> : null}
			<InteractionCardActions as="div">
				<Button
					variant="primary"
					loading={answer.isPending}
					disabled={!ready}
					onClick={() => answer.submit(custom ? { text: text.trim() } : choice === null ? {} : { optionId: choice })}
				>
					{t("questionCards.reply")}
				</Button>
			</InteractionCardActions>
		</InteractionCard>
	);
}
