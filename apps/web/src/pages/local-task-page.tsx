import { ComposerFrame, MessageBubble, SystemNotice } from "@yonder/chat-presentation";
import type { ModelEffort } from "@yonder/protocol";
import { Button, EmptyState, IconButton, Spinner } from "@yonder/ui-components";
import { ConfirmDialog, PageFrame } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ArrowUp } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ComposerQuoteBar, ComposerQuoteContext, type DraftQuote, quoteInput } from "../app/composer-quote.tsx";
import { ModelPicker } from "../app/model-picker.tsx";
import { type LocalChatGptChoice, useLocalChatGptChoices } from "../lib/local-chatgpt-choices.ts";
import type { LocalFilesContext } from "../lib/local-files.ts";
import { type LocalTask, type LocalTaskHistory, useLocalTaskHistory } from "../lib/local-task-history.ts";
import { useLocalTaskResult } from "../lib/local-task-result.ts";
import { sendLocalTask, stopLocalTask, useLocalTaskActivity } from "../lib/local-task-run.ts";
import { MessageMenu, type MessageMenuTarget, stopReplyMenuItem } from "./message-menu.tsx";
import { StaticMessageBubble } from "./static-message-bubble.tsx";
import { type MenuPoint, useLongPress } from "./use-long-press.ts";

export function LocalTaskPage({ id }: { id: string }) {
	const { t } = useTranslation();
	const { context, history, tasks } = useLocalTaskHistory();
	const choices = useLocalChatGptChoices(Boolean(context && history));
	const task = tasks.find((candidate) => candidate.id === id);
	if (context && history && task)
		return (
			<LocalTranscript
				key={`${context.sessionId}:${id}`}
				context={context}
				history={history}
				task={task}
				choices={choices}
			/>
		);
	return (
		<PageFrame title={t("tasks.itemHeading")} titleAlign="start">
			<div className="flex flex-1 items-center justify-center">
				<EmptyState title={t("tasks.localOnly")} />
			</div>
		</PageFrame>
	);
}

function LocalTranscript({
	context,
	history,
	task,
	choices,
}: {
	context: LocalFilesContext;
	history: LocalTaskHistory;
	task: LocalTask;
	choices: LocalChatGptChoice[];
}) {
	const { t } = useTranslation();
	const [modelError, setModelError] = useState(false);
	const [switchTo, setSwitchTo] = useState<LocalChatGptChoice>();
	const [draft, setDraft] = useState("");
	const [quote, setQuote] = useState<DraftQuote>();
	const [stopMenu, setStopMenu] = useState<(MessageMenuTarget & { requestId: string }) | null>(null);
	const activity = useLocalTaskActivity(context, task.id);
	const { share, sending } = useLocalTaskResult(context, history, task.id);
	const latest = task.messages.at(-1);
	const running = activity?.inProgress ? activity : undefined;
	const canStop = running && !running.stopping;
	const openStopMenu = (point: MenuPoint) => {
		if (!canStop) return;
		setStopMenu({
			...point,
			requestId: running.requestId,
			items: [stopReplyMenuItem(t("tasks.localStop"), () => void stopLocalTask(context, task.id))],
		});
	};
	const closeStopMenu = useCallback(() => setStopMenu(null), []);
	const { handlers: stopMenuHandlers } = useLongPress(canStop ? openStopMenu : undefined);
	const stopMenuOpen = Boolean(canStop && stopMenu?.requestId === running.requestId);
	const choice = choices.find((model) => model.id === task.choiceId);
	const changeModel = (model: LocalChatGptChoice, effort: ModelEffort | null) => {
		try {
			history.update(task.id, (current) =>
				current?.choiceId === task.choiceId
					? { ...current, choiceId: model.id, modelName: model.name, effort }
					: current,
			);
			setModelError(false);
		} catch {
			setModelError(true);
		}
	};
	const messages = useRef<HTMLDivElement>(null);
	const editor = useRef<HTMLTextAreaElement>(null);
	const follow = useRef(true);
	const count = task.messages.length;
	const delta = activity?.text;
	useLayoutEffect(() => {
		const view = messages.current;
		if (view && follow.current && (count || delta)) view.scrollTop = view.scrollHeight;
	}, [count, delta]);
	const prompt = draft.trim();
	const send = () => {
		if (!choice?.usable || !prompt) return;
		follow.current = true;
		void sendLocalTask(context, history, task.id, quoteInput(quote, prompt).body, choice, () => {
			setDraft((current) => (current === draft ? "" : current));
			setQuote((current) => (current === quote ? undefined : current));
		}).then((resultId) => {
			if (resultId) void share(resultId);
		});
	};

	return (
		<PageFrame
			title={
				<h1 className="truncate">
					{canStop ? (
						<button
							type="button"
							{...stopMenuHandlers}
							aria-haspopup="menu"
							aria-expanded={stopMenuOpen}
							className="max-w-full truncate rounded-[var(--radius-control)]"
							onClick={(event) => {
								const from = event.currentTarget;
								const { left: x, bottom: y } = from.getBoundingClientRect();
								openStopMenu({ x, y, from, target: from });
							}}
						>
							{task.title}
						</button>
					) : (
						task.title
					)}
				</h1>
			}
			titleAlign="start"
			scroll={false}
		>
			<ComposerQuoteContext
				value={{
					conversationId: task.id,
					quote,
					setQuote,
					focusEditor: () => editor.current?.focus({ preventScroll: true }),
				}}
			>
				<div className="flex min-h-0 flex-1 flex-col">
					<div
						ref={messages}
						className="flex min-h-0 flex-1 flex-col gap-[var(--spacing-4)] overflow-y-auto overscroll-contain"
						onScroll={(event) => {
							const view = event.currentTarget;
							follow.current = view.scrollHeight - view.clientHeight - view.scrollTop < 48;
						}}
					>
						{task.messages.map((message) => (
							<StaticMessageBubble
								key={message.id}
								scope={task.id}
								id={message.id}
								self={message.role === "user"}
								header={
									message.incomplete && (
										<span
											role={latest === message ? "alert" : undefined}
											className="text-caption text-[var(--color-text-secondary)]"
										>
											{t(
												message.incomplete === "stopped"
													? "tasks.localStopped"
													: message.incomplete === "limit"
														? "tasks.localOutputLimit"
														: "tasks.localInterrupted",
											)}
										</span>
									)
								}
							>
								<p className="message-content whitespace-pre-wrap">{message.content}</p>
							</StaticMessageBubble>
						))}
						{delta ? <LocalMessageBubble self={false} text={delta} /> : null}
						{running && !running.text ? (
							<div role="status" aria-label={t("app.loading")}>
								<Spinner size="sm" />
							</div>
						) : null}
						{modelError && (
							<SystemNotice as="div" role="alert" tone="action">
								{t("tasks.localStorageFailed")}
							</SystemNotice>
						)}
						{activity?.error ? (
							<SystemNotice as="div" role="alert" tone="action">
								{t(activity.error)}
							</SystemNotice>
						) : null}
						{task.shareWithBot !== false && latest?.completedWith && !latest.shared && sending !== latest.id ? (
							<SystemNotice as="div" role="alert" tone="action">
								{t("tasks.localShareFailed")}
								<Button size="sm" variant="link" onClick={() => void share(latest.id)}>
									{t("app.retry")}
								</Button>
							</SystemNotice>
						) : null}
					</div>
					<form
						className="mt-[var(--spacing-4)] shrink-0"
						onSubmit={(event) => {
							event.preventDefault();
							send();
						}}
					>
						<ComposerFrame as="div">
							<ComposerQuoteBar />
							<div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[var(--spacing-2)]">
								<textarea
									ref={editor}
									rows={1}
									aria-label={t("tasks.localPrompt")}
									placeholder={t("tasks.localPrompt")}
									value={draft}
									onChange={(event) => setDraft(event.currentTarget.value)}
									onKeyDown={(event) => {
										if (
											event.key !== "Enter" ||
											event.shiftKey ||
											event.nativeEvent.isComposing ||
											event.nativeEvent.keyCode === 229
										)
											return;
										event.preventDefault();
										if (!event.repeat) send();
									}}
									className="composer-text-style col-span-2 min-w-0 [field-sizing:content] max-h-[30vh] resize-none bg-transparent placeholder:text-[var(--color-text-tertiary)]"
								/>
								<ModelPicker
									allowLocal
									hideFollow
									choices={choices}
									choice={choice}
									effort={task.effort}
									busy={Boolean(running)}
									effectiveName={choice?.name ?? task.modelName}
									onChange={(model, effort) => {
										const next = choices.find((candidate) => candidate.id === model?.id);
										if (!next?.usable) return;
										if (count && choice?.accountId !== next.accountId) setSwitchTo(next);
										else changeModel(next, effort);
									}}
								/>
								{prompt && (
									<IconButton
										type="submit"
										variant="primary"
										aria-label={t("chat.disabledSend")}
										disabled={!choice?.usable}
									>
										<ArrowUp size={ICON_SIZE.md} aria-hidden="true" />
									</IconButton>
								)}
							</div>
						</ComposerFrame>
					</form>
				</div>
			</ComposerQuoteContext>
			{stopMenuOpen && stopMenu ? <MessageMenu target={stopMenu} onClose={closeStopMenu} /> : null}
			{switchTo && (
				<ConfirmDialog
					open
					tone="primary"
					title={t("tasks.localSwitchTitle")}
					body={t("tasks.localSwitchHistory", { account: switchTo.providerName ?? switchTo.name })}
					confirmLabel={t("tasks.localSwitchAccount")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					onCancel={() => setSwitchTo(undefined)}
					onConfirm={() => {
						changeModel(switchTo, null);
						setSwitchTo(undefined);
					}}
				/>
			)}
		</PageFrame>
	);
}

function LocalMessageBubble({ self, text }: { self: boolean; text: string }) {
	return (
		<div className={self ? "flex justify-end" : "flex justify-start"}>
			<MessageBubble as="div" self={self}>
				<p className="message-content whitespace-pre-wrap">{text}</p>
			</MessageBubble>
		</div>
	);
}
