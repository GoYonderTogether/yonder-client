import type { QuestionDraftAnswer } from "@yonder/chat-model";
import { InteractionCard } from "@yonder/chat-presentation";
import { type Attachment, QUESTION_ANSWER_MAX_LENGTH, type QuestionPrompt } from "@yonder/protocol";
import { cn, IconButton } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check } from "lucide-react";
import { Fragment, type KeyboardEvent, type ReactNode, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { MessageAttachments } from "./message-attachments.tsx";

function QuestionImage({ id, attachments }: { id: string | undefined; attachments: readonly Attachment[] }) {
	const image = attachments.find((file) => file.id === id && file.kind === "image");
	return image ? <MessageAttachments attachments={[image]} /> : null;
}

export function QuestionFrame({
	question,
	settled,
	chat,
	navigation,
	marker,
	setting,
	children,
}: {
	question: QuestionPrompt;
	settled: boolean;
	chat?: "editing" | "answered";
	navigation?: ReactNode;
	marker?: ReactNode;
	setting?: boolean;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const answered = chat === "answered";
	const showType = !setting && !settled && (question.kind === "multiple" || (!chat && question.kind === "single"));
	return (
		<InteractionCard
			as="div"
			className={cn(
				!setting && (!settled || answered) && "interaction-card-question",
				answered && "interaction-card-answered",
				settled && !answered && "interaction-card-settled",
			)}
			label={question.question}
			title={
				<>
					{navigation}
					{question.question}
				</>
			}
			detail={settled && !answered ? undefined : question.description}
			marker={
				showType ? (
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

// Browsing a one-tap radio group with the arrow keys must not send an answer.
function browseRadio(event: KeyboardEvent<HTMLInputElement>) {
	if (event.key === "Enter") {
		event.preventDefault();
		if (!event.repeat && !event.nativeEvent.isComposing && event.keyCode !== 229) event.currentTarget.click();
		return;
	}
	const step =
		event.key === "ArrowUp" || event.key === "ArrowLeft"
			? -1
			: event.key === "ArrowDown" || event.key === "ArrowRight"
				? 1
				: 0;
	if (!step) return;
	event.preventDefault();
	const radios = Array.from(
		event.currentTarget.closest("fieldset")?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? [],
	);
	radios[(radios.indexOf(event.currentTarget) + step + radios.length) % radios.length]?.focus();
}

export function QuestionCardFields({
	question,
	answer,
	attachments = [],
	disabled,
	change,
	chat,
	commit,
	canCommit,
}: {
	question: QuestionPrompt;
	answer: QuestionDraftAnswer;
	attachments?: readonly Attachment[];
	disabled: boolean;
	change: (answer: QuestionDraftAnswer) => void;
	chat?: "editing" | "answered";
	commit?: (() => void) | undefined;
	canCommit?: boolean | undefined;
}) {
	const { t } = useTranslation();
	const id = useId();
	const focusCustom = useRef(false);
	const multiple = question.kind === "multiple";
	const answered = chat === "answered";
	const custom = t("questionCards.custom");
	const hint = chat && question.kind !== "text" ? custom : question.customPlaceholder?.trim() || undefined;
	return (
		<>
			<QuestionImage id={question.imageId} attachments={attachments} />
			{question.kind === "text" ? null : (
				<fieldset className="interaction-card-choices" aria-label={question.question}>
					{[...(question.options ?? []), null].map((option) => {
						const selected = option ? answer.optionIds.includes(option.id) : Boolean(answer.custom);
						return (
							<Fragment key={option ? `choice:${option.id}` : "custom"}>
								<label
									data-focus-frame
									className={cn(
										"interaction-card-choice",
										!option && "interaction-card-custom",
										selected && "interaction-card-choice-selected",
									)}
								>
									<input
										data-focus-proxy
										type={multiple ? "checkbox" : "radio"}
										name={id}
										checked={selected}
										disabled={disabled}
										className="sr-only"
										onKeyDown={chat && !multiple ? browseRadio : undefined}
										// An already checked radio doesn't emit change when retrying or revisiting a page.
										onClick={chat && selected && option && !multiple ? () => change(answer) : undefined}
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
									<span className="message-option-choice whitespace-pre-wrap">
										{option?.label ?? (answered && selected ? answer.text : custom)}
									</span>
									{selected && (
										<Check
											aria-hidden
											className="interaction-card-check"
											size={ICON_SIZE.sm}
											strokeWidth={ICON_STROKE.selected}
										/>
									)}
								</label>
								{option?.imageId && <QuestionImage id={option.imageId} attachments={attachments} />}
							</Fragment>
						);
					})}
				</fieldset>
			)}
			{answered ? (
				question.kind === "text" && answer.text ? (
					<p className="whitespace-pre-wrap wrap-anywhere">{answer.text}</p>
				) : null
			) : question.kind === "text" || answer.custom ? (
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
					placeholder={hint}
					maxLength={QUESTION_ANSWER_MAX_LENGTH}
					value={answer.text}
					disabled={disabled}
					onChange={(event) => change({ ...answer, text: event.currentTarget.value })}
					onKeyDown={(event) => {
						if (
							!commit ||
							event.key !== "Enter" ||
							event.shiftKey ||
							event.nativeEvent.isComposing ||
							event.keyCode === 229
						)
							return;
						event.preventDefault();
						if (canCommit) commit();
					}}
				/>
			) : null}
			{commit && (
				<IconButton
					className="self-end"
					aria-label={t("questionCards.submit")}
					disabled={disabled || !canCommit}
					onClick={commit}
				>
					<Check aria-hidden size={ICON_SIZE.md} strokeWidth={ICON_STROKE.selected} />
				</IconButton>
			)}
		</>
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
