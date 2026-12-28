import type { ItemDetail } from "@yonder/protocol";
import { Button, FileTypeIcon, IconButton, Menu, type MenuItem, TaskGlyph } from "@yonder/ui-components";
import { ApiError, useItem, useItemActions } from "@yonder/ui-data";
import { ConfirmDialog, SidePageActions, useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Ellipsis } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { itemUnavailable } from "./item-access.ts";
import { itemLatestSummary } from "./item-updates.ts";
import { itemActions } from "./items-format.ts";
import { memoryFileRoute, useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import { pathLastSegment } from "./memory/memory-view.ts";
import { MessageContent } from "./message-content.tsx";
import { taskStatement } from "./task-brief.ts";
import { FullTaskLink } from "./task-open-link.tsx";
import { TaskProgress } from "./task-progress.tsx";
import { isReadingTask, TaskDisclosure } from "./task-reading.tsx";

export function useOpenTaskDetail() {
	const side = useOptionalSidePanel();
	const { t } = useTranslation();
	return (id: string, title: string): boolean => {
		if (!side) return false;
		side.open({
			key: `task:${id}`,
			title,
			icon: <TaskGlyph size={ICON_SIZE.sm} aria-hidden="true" />,
			primaryTabLabel: t("tasks.progressTitle"),
			preferredWidth: 440,
			content: <TaskDetail key={id} id={id} />,
		});
		return true;
	};
}

export function TaskOutputFiles({ paths }: { paths: readonly string[] }) {
	const open = useOpenMemoryFile();
	return paths.length ? (
		<ul className="flex flex-col gap-[var(--spacing-2)]">
			{[...new Set(paths)].map((path) => (
				<li key={path}>
					<Link
						to={memoryFileRoute(path)}
						className="inline-flex max-w-full items-center gap-[var(--spacing-2)] text-[var(--color-accent-text)] underline-offset-2 hover:underline"
						onClick={(event) => {
							if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
							event.preventDefault();
							open(path);
						}}
					>
						<FileTypeIcon file={{ name: pathLastSegment(path) }} size={16} />
						<span className="truncate">{pathLastSegment(path)}</span>
					</Link>
				</li>
			))}
		</ul>
	) : null;
}

export function TaskDetail({
	id,
	botId,
	disconnected = false,
	onShowMessages,
}: {
	disconnected?: boolean;
	id: string;
	botId?: string;
	onShowMessages?: () => void;
}) {
	const { t, i18n } = useTranslation();
	const query = useItem(id);
	const item = itemUnavailable(query.error) ? undefined : query.data;
	const { actionMenu, actionError } = useItemControls(
		onShowMessages ? item : undefined,
		disconnected || query.isPaused || query.isError || query.isPlaceholderData,
		Boolean(
			item?.source === "conversation" &&
				item.id === item.conversationId &&
				(item.progress?.unit === "rows" || item.pause || item.connectorIntake),
		),
	);
	if (item && botId && item.botMemberId !== botId)
		return (
			<p role="alert" className="p-[var(--spacing-4)]">
				{t("tasks.itemNotFound")}
			</p>
		);
	if (!item)
		return (
			<div className="p-[var(--spacing-4)] text-[var(--color-text-secondary)]" role="status">
				{t(
					query.error instanceof ApiError && query.error.code === "not_found"
						? "tasks.itemNotFound"
						: query.isError
							? "app.loadFailed"
							: "app.loading",
				)}
				{query.isError ? (
					<Button variant="link" onClick={() => void query.refetch()}>
						{t("app.retry")}
					</Button>
				) : null}
			</div>
		);
	const result =
		onShowMessages &&
		botId &&
		item.id === id &&
		!query.isPlaceholderData &&
		isReadingTask(item) &&
		item.state === "completed"
			? item.result?.trim()
			: null;
	const summary = result && itemLatestSummary(item, i18n.resolvedLanguage ?? i18n.language);
	const showResult =
		result &&
		result !== item.title.trim() &&
		result !== summary &&
		(!summary || taskStatement(result, item.title) !== summary) &&
		!item.relatedMessages?.some((message) => message.body?.trim() === result);
	const instruction = item.source === "conversation" ? null : item.instruction?.trim();
	return (
		<div
			data-task-pane-reader
			className="mx-auto flex w-full min-w-0 max-w-[var(--width-reading)] flex-col gap-[var(--spacing-6)] p-[var(--spacing-4)]"
		>
			{!onShowMessages && <FullTaskLink id={id} />}
			{actionMenu && <SidePageActions placement="title">{actionMenu}</SidePageActions>}
			{actionError}
			<TaskProgress key={item.id} item={item} showTitle={Boolean(onShowMessages)} onShowMessages={onShowMessages} />
			{showResult && <MessageContent body={result} />}
			{onShowMessages && (item.source === "meeting" || item.source === "conversation") && (
				<Link
					className="self-start text-caption text-[var(--color-accent-text)] hover:underline"
					to={`/tasks/${encodeURIComponent(id)}`}
					state={{ fromBotActivity: true }}
				>
					{t("tasks.showOriginal")}
				</Link>
			)}
			{item.files?.length ? <TaskOutputFiles paths={item.files} /> : null}
			{!onShowMessages &&
			instruction &&
			instruction !== item.title &&
			instruction !== item.result &&
			!("hasOriginMessage" in item && item.hasOriginMessage) ? (
				<TaskDisclosure label={t("tasks.taskInstructions")}>
					<MessageContent body={instruction} />
				</TaskDisclosure>
			) : null}
		</div>
	);
}

// The same execution controls apply in chat and in historical item readers.
export function useItemControls(item: ItemDetail | undefined, disconnected: boolean, intake: boolean) {
	const { t } = useTranslation();
	const actions = useItemActions();
	const [stopping, setStopping] = useState<string | null>(null);
	if (!item) return { actionMenu: null, actionError: null };
	const allowed = itemActions(item);
	const subtaskAction =
		item.source === "subtask" && item.pausable ? (item.state === "paused" ? "resume" : "pause") : undefined;
	const busy = disconnected || actions.cancel.isPending || actions.subtask.isPending;
	const options: MenuItem[] = [];
	if (subtaskAction)
		options.push({
			id: "subtask",
			label: t(subtaskAction === "pause" ? "tasks.itemPause" : "tasks.itemResume"),
			disabled: busy,
		});
	const canStop = item.cancellable && (intake || allowed.cancel);
	if (canStop) options.push({ id: "cancel", label: t("tasks.itemCancel"), tone: "danger", disabled: busy });
	const actionMenu = options.length ? (
		<>
			<Menu
				label={t("tasks.itemActions")}
				items={options}
				trigger={(props) => (
					<IconButton {...props} size="sm" aria-label={t("tasks.itemActions")}>
						<Ellipsis size={ICON_SIZE.lg} strokeWidth={ICON_STROKE.normal} aria-hidden />
					</IconButton>
				)}
				onSelect={(id) => {
					if (busy) return;
					if (id === "subtask" && subtaskAction) {
						actions.cancel.reset();
						actions.subtask.mutate({ id: item.id, action: subtaskAction });
					} else if (id === "cancel" && canStop) {
						setStopping(item.id);
					}
				}}
			/>
			{stopping === item.id && canStop && (
				<ConfirmDialog
					open
					title={t("tasks.itemCancel")}
					body={item.title}
					confirmLabel={t("tasks.itemCancel")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					backLabel={t("app.back")}
					onCancel={() => setStopping(null)}
					onConfirm={() => {
						setStopping(null);
						if (busy || !canStop) return;
						actions.subtask.reset();
						actions.cancel.mutate(item.id);
					}}
				/>
			)}
		</>
	) : null;
	const failed = [actions.cancel, actions.subtask].find((action) => action.isError);
	const failure =
		failed === actions.cancel
			? "tasks.itemCancelFailed"
			: failed && (actions.subtask.variables?.action === "resume" ? "tasks.itemResumeFailed" : "tasks.itemPauseFailed");
	const reason = failed?.error;
	const actionError = failure ? (
		<p role="alert" className="text-caption text-[var(--color-danger)]">
			{t(failure)}
			{reason instanceof ApiError ? ` ${t(reason.messageKey)}` : null}
		</p>
	) : null;
	return { actionMenu, actionError };
}
