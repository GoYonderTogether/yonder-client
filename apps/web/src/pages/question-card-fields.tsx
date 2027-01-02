import { type QuestionDraftAnswer, questionAnswerText } from "@yonder/chat-model";
import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import {
	type Attachment,
	QUESTION_ANSWER_MAX_LENGTH,
	type QuestionAnswer,
	type QuestionPrompt,
} from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageCardImage } from "./message-options.tsx";

function QuestionImage({ id, attachments }: { id: string | undefined; attachments: readonly Attachment[] }) {
	const image = attachments.find((file) => file.id === id && file.kind === "image");
	return image ? <MessageCardImage key={image.id} file={image} /> : null;
}

export function QuestionFrame({
	question,
	settled,
	marker,
	setting,
	children,
}: {
	question: QuestionPrompt;
	settled: boolean;
	marker?: ReactNode;
	setting?: boolean;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const choice = !setting && !settled && question.kind !== "text";
	return (
		<InteractionCard
			as="div"
			className={settled ? "interaction-card-settled" : setting ? undefined : "interaction-card-question"}
			label={question.question}
			title={question.question}
			detail={settled ? undefined : question.description}
			marker={
				choice ? (
					<span className="flex flex-wrap items-baseline gap-[var(--spacing-2)]">
						<span>{t(question.kind === "single" ? "questionCards.single" : "questionCards.multiple")}</span>
						{marker}
					</span>
				) : (
					marker
				)
			}
		>
			{children}
		</InteractionCard>
	);
}

export function QuestionCardFields({
	question,
	answer,
	attachments = [],
	disabled,
	change,
}: {
	question: QuestionPrompt;
	answer: QuestionDraftAnswer;
	attachments?: readonly Attachment[];
	disabled: boolean;
	change: (answer: QuestionDraftAnswer) => void;
}) {
	const { t } = useTranslation();
	const id = useId();
	const focusCustom = useRef(false);
	const multiple = question.kind === "multiple";
	const custom = t("questionCards.custom");
	return (
		<>
			<QuestionImage id={question.imageId} attachments={attachments} />
			{question.kind === "text" ? null : (
				<fieldset className="interaction-card-choices" aria-label={question.question} disabled={disabled}>
					{[...(question.options ?? []), null].map((option) => {
						const selected = option ? answer.optionIds.includes(option.id) : Boolean(answer.custom);
						return (
							<label
								data-focus-frame
								className={`interaction-card-choice${selected ? " interaction-card-choice-selected" : ""}`}
								key={option ? `choice:${option.id}` : "custom"}
							>
								<input
									data-focus-proxy
									type={multiple ? "checkbox" : "radio"}
									name={id}
									checked={selected}
									className="mt-[var(--spacing-1)] shrink-0 accent-[var(--color-accent)]"
									onChange={({ currentTarget: { checked } }) => {
										if (!option) {
											focusCustom.current = checked;
											change({ ...answer, optionIds: multiple ? answer.optionIds : [], custom: checked });
											return;
										}
										const optionIds = multiple
											? selected
												? answer.optionIds.filter((value) => value !== option.id)
												: [...answer.optionIds, option.id]
											: [option.id];
										change({ ...answer, optionIds, custom: multiple && answer.custom === true });
									}}
								/>
								<span className="message-option-choice">
									<span>{option?.label ?? custom}</span>
									<QuestionImage id={option?.imageId} attachments={attachments} />
								</span>
							</label>
						);
					})}
				</fieldset>
			)}
			{question.kind === "text" || answer.custom ? (
				<textarea
					ref={(field) => {
						if (field && focusCustom.current) {
							focusCustom.current = false;
							field.focus();
						}
					}}
					aria-label={question.kind === "text" ? question.question : custom}
					className="interaction-card-field boxed-edit resize-y"
					rows={2}
					placeholder={question.customPlaceholder?.trim() || undefined}
					maxLength={QUESTION_ANSWER_MAX_LENGTH}
					value={answer.text}
					disabled={disabled}
					onChange={(event) => change({ ...answer, text: event.currentTarget.value })}
				/>
			) : null}
		</>
	);
}

export function QuestionCardAnswers({ answers }: { answers: { question: QuestionPrompt; answer: QuestionAnswer }[] }) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(false);
	const id = useId();
	const first = answers[0];
	if (!first) return null;
	return (
		<div className="interaction-card-result">
			<CardReceipt label={questionAnswerText(first.question, first.answer)} />
			{answers.length > 1 ? (
				<>
					<dl id={id} className="interaction-card-breakdown" hidden={!expanded}>
						{expanded
							? answers.slice(1).map(({ question, answer }) => (
									<div key={question.id}>
										<dt className="interaction-card-status">{question.question}</dt>
										<dd className="m-0">{questionAnswerText(question, answer)}</dd>
									</div>
								))
							: null}
					</dl>
					<InteractionCardActions as="div">
						<Button
							size="sm"
							variant="ghost"
							aria-controls={id}
							aria-expanded={expanded}
							onClick={() => setExpanded(!expanded)}
						>
							{t(expanded ? "questionCards.collapseAnswers" : "questionCards.viewAnswers")}
						</Button>
					</InteractionCardActions>
				</>
			) : null}
		</div>
	);
}

export function CardReceipt({ label }: { label: string }) {
	return (
		<div role="status" className="interaction-card-state-badge self-start">
			<Check
				aria-hidden
				className="interaction-card-answer-icon"
				size={ICON_SIZE.sm}
				strokeWidth={ICON_STROKE.selected}
			/>
			<span className="wrap-anywhere">{label}</span>
		</div>
	);
}
