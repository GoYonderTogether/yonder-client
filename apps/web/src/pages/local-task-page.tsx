import { ComposerFrame, MessageBubble, SystemNotice } from "@yonder/chat-presentation";
import { Button, EmptyState, IconButton, Spinner } from "@yonder/ui-components";
import { Overlay, PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ArrowUp, ChevronDown } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { ComposerQuoteBar, ComposerQuoteContext, type DraftQuote, quoteInput } from "../app/composer-quote.tsx";
import { type LocalChatGptChoice, useLocalChatGptChoices } from "../lib/local-chatgpt-choices.ts";
import type { LocalFilesContext } from "../lib/local-files.ts";
import { type LocalTask, type LocalTaskHistory, useLocalTaskHistory } from "../lib/local-task-history.ts";
import { useLocalTaskResult } from "../lib/local-task-result.ts";
import { NEW_LOCAL_TASK } from "../lib/local-task-route.ts";
import { sendLocalTask, stopLocalTask, useLocalTaskActivity } from "../lib/local-task-run.ts";
import { LocalTaskModel } from "./local-task-model.tsx";
import { MessageMenu, type MessageMenuTarget, stopReplyMenuItem } from "./message-menu.tsx";
import { StaticMessageBubble } from "./static-message-bubble.tsx";
import { type MenuPoint, useLongPress } from "./use-long-press.ts";

export function LocalTaskPage({ id }: { id: string }) {
	const { t } = useTranslation();
	const { context, history, tasks } = useLocalTaskHistory();
	const choices = useLocalChatGptChoices(Boolean(context && history));
	const navigate = useNavigate();
	const task = tasks.find((candidate) => candidate.id === id);
	if (context && history && id === NEW_LOCAL_TASK) {
		return (
			<PageFrame title={t("tasks.localNew")} titleAlign="start">
				<LocalTaskModel
					choices={choices}
					onSave={(choice, effort, shareWithBot) => {
						const id = `local-${crypto.randomUUID()}`;
						history.update(id, () => ({
							id,
							title: t("tasks.localNew"),
							choiceId: choice.id,
							modelName: choice.name,
							effort,
							shareWithBot,
							messages: [],
						}));
						navigate(`/tasks/${id}`, { replace: true });
					}}
				/>
			</PageFrame>
		);
	}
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
		<PageFrame title={t("tasks.localHeading")} titleAlign="start">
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
	const { mode } = useShellChrome();
	const [modelOpen, setModelOpen] = useState(false);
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
	const messages = useRef<HTMLDivElement>(null);
	const follow = useRef(true);
	const count = task.messages.length;
	const delta = running?.text;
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
							className="max-w-full truncate rounded-[var(--radius-control)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent)]"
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
			action={
				<Button
					size="sm"
					variant="ghost"
					disabled={Boolean(running)}
					onClick={() => setModelOpen(true)}
					aria-label={t("models.taskModel")}
					className="min-w-0"
				>
					<span className="truncate">{choice?.name ?? task.modelName}</span>
					<ChevronDown size={ICON_SIZE.sm} aria-hidden="true" />
				</Button>
			}
		>
			<ComposerQuoteContext value={{ conversationId: task.id, quote, setQuote }}>
				<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
					<div
						ref={messages}
						className="flex min-h-0 flex-1 flex-col gap-[var(--spacing-4)] overflow-y-auto overscroll-contain"
						onScroll={(event) => {
							const view = event.currentTarget;
							follow.current = view.scrollHeight - view.clientHeight - view.scrollTop < 48;
						}}
					>
						{task.messages.map((message) => (
							<StaticMessageBubble key={message.id} scope={task.id} id={message.id} self={message.role === "user"}>
								<p className="message-content whitespace-pre-wrap">{message.content}</p>
							</StaticMessageBubble>
						))}
						{running?.text ? <LocalMessageBubble self={false} text={running.text} /> : null}
						{running && !running.text ? (
							<div role="status" aria-label={t("app.loading")}>
								<Spinner size="sm" />
							</div>
						) : null}
						{activity?.error ? (
							<SystemNotice as="div" role="alert" tone="action">
								{t(activity.error)}
							</SystemNotice>
						) : null}
						{task.shareWithBot && latest?.completedWith && !latest.shared && sending !== latest.id ? (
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
							<div className="grid grid-cols-[minmax(0,1fr)_var(--control-md)] items-end gap-[var(--spacing-2)]">
								<textarea
									rows={2}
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
									className="composer-text-style min-w-0 resize-none bg-transparent outline-none placeholder:text-[var(--color-text-tertiary)]"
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
			{modelOpen ? (
				<Overlay
					open
					mode={mode}
					size="small"
					title={t("models.taskModel")}
					closeLabel={t("app.close")}
					onClose={() => setModelOpen(false)}
				>
					<div className="p-[var(--spacing-4)]">
						<LocalTaskModel
							choices={choices}
							task={task}
							onSave={(model, effort, shareWithBot) => {
								history.update(
									task.id,
									(current) =>
										current && { ...current, choiceId: model.id, modelName: model.name, effort, shareWithBot },
								);
								if (shareWithBot && !task.shareWithBot && latest?.completedWith) void share(latest.id);
								setModelOpen(false);
							}}
						/>
					</div>
				</Overlay>
			) : null}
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
