import type { ItemDetail } from "@yonder/protocol";
import { Button, FileTypeIcon, IconButton, Menu, type MenuItem, TaskGlyph } from "@yonder/ui-components";
import { ApiError, useBotStatus, useItem, useItemActions } from "@yonder/ui-data";
import { ConfirmDialog, SidePageActions, useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Ellipsis } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { activityPreview, activitySince, activityState } from "./bot-status/activity-item.ts";
import { itemUnavailable } from "./item-access.ts";
import { groupItems } from "./item-groups.ts";
import { itemLatestSummary, itemUpdatedAt } from "./item-updates.ts";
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

function RelatedActivity({ item, overview }: { item: ItemDetail; overview: boolean }) {
	const { t, i18n } = useTranslation();
	const location = useLocation();
	// Older roots can acquire siblings before their detail response has a group ID.
	const status = useBotStatus(
		item.botMemberId,
		undefined,
		activitySince().toISOString(),
		!item.executions && Boolean(item.groupId),
	);
	const rows = item.executions
		? item.executions.filter((row) => overview || row.id !== item.id).reverse()
		: groupItems([item, ...(status.data?.items ?? []), ...(status.older ?? []).flatMap((page) => page.items ?? [])])
				.find((group) => group.items.some((member) => member.id === item.id && member.botMemberId === item.botMemberId))
				?.items.filter((member) => member.id !== item.id);
	if (!rows?.length) return null;
	const date = new Intl.DateTimeFormat(i18n.language, {
		month: "numeric",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
	return (
		<section>
			<h3 className="text-caption text-[var(--color-text-secondary)]">{t("tasks.activityHistory")}</h3>
			<ul className="divide-y divide-[var(--color-border-subtle)]">
				{rows.map((row) => {
					const search = new URLSearchParams(location.search);
					search.set("focus", row.id);
					search.delete("overview");
					const at = itemUpdatedAt(row);
					const state = activityState(row);
					return (
						<li key={row.id}>
							<Link
								to={{ search: search.toString(), hash: location.hash }}
								state={{
									focusOrigin: {
										key: location.key,
										conversationId: item.conversationId,
										itemId: row.id,
										avatar: false,
									},
								}}
								className="flex flex-col gap-[var(--spacing-1)] py-[var(--spacing-3)] text-body hover:text-[var(--color-accent-text)]"
							>
								<span className="line-clamp-2 wrap-anywhere">
									{activityPreview(row.briefTitle?.trim() || row.title) || t("tasks.itemHeading")}
								</span>
								<span className="text-caption text-[var(--color-text-secondary)]">
									<time dateTime={at}>{date.format(new Date(at))}</time>
									{state && ` · ${t(state)}`}
								</span>
							</Link>
						</li>
					);
				})}
			</ul>
		</section>
	);
}

export function TaskDetail({
	id,
	overview = false,
	botId,
	disconnected = false,
	onShowMessages,
}: {
	overview?: boolean;
	disconnected?: boolean;
	id: string;
	botId?: string;
	onShowMessages?: () => void;
}) {
	const { t, i18n } = useTranslation();
	const query = useItem(id, overview);
	const item =
		!itemUnavailable(query.error) && !query.isPlaceholderData && query.data?.id === id ? query.data : undefined;
	const aggregate = Boolean(overview && item?.executions && item.executions.length > 1);
	const { actionMenu, actionError } = useItemControls(
		onShowMessages && !aggregate ? item : undefined,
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
		onShowMessages && botId && isReadingTask(item) && item.state === "completed" ? item.result?.trim() : null;
	const summary = result && itemLatestSummary(item, i18n.resolvedLanguage ?? i18n.language);
	const technical = result && activityPreview(result) !== result;
	const showResult =
		result &&
		result !== item.title.trim() &&
		(technical || (result !== summary && (!summary || taskStatement(result, item.title) !== summary))) &&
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
			{showResult &&
				!item.progressMarkdown?.trim() &&
				(technical ? (
					<TaskDisclosure label={t("tasks.detailedResult")}>
						<MessageContent body={result} />
					</TaskDisclosure>
				) : (
					<MessageContent body={result} />
				))}
			{onShowMessages && botId && item.source === "subtask" && <RelatedActivity item={item} overview={aggregate} />}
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
	const splitRoot =
		item.source === "subtask" && item.executions && item.executions.length > 1 ? item.groupId : undefined;
	const busy = disconnected || actions.cancel.isPending || actions.subtask.isPending || actions.split.isPending;
	const options: MenuItem[] = [];
	if (subtaskAction)
		options.push({
			id: "subtask",
			label: t(subtaskAction === "pause" ? "tasks.itemPause" : "tasks.itemResume"),
			disabled: busy,
		});
	if (splitRoot) options.push({ id: "split", label: t("tasks.splitExecution"), disabled: busy });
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
					if (id === "split" && splitRoot) {
						actions.cancel.reset();
						actions.subtask.reset();
						actions.split.mutate({ id: splitRoot, executionId: item.id });
					} else if (id === "subtask" && subtaskAction) {
						actions.split.reset();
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
						actions.split.reset();
						actions.cancel.mutate(item.id);
					}}
				/>
			)}
		</>
	) : null;
	const failed = [actions.cancel, actions.subtask, actions.split].find((action) => action.isError);
	const failure =
		failed === actions.split
			? "tasks.splitFailed"
			: failed === actions.cancel
				? "tasks.itemCancelFailed"
				: failed &&
					(actions.subtask.variables?.action === "resume" ? "tasks.itemResumeFailed" : "tasks.itemPauseFailed");
	const reason = failed?.error;
	const actionError = failure ? (
		<p role="alert" className="text-caption text-[var(--color-danger)]">
			{t(failure)}
			{reason instanceof ApiError ? ` ${t(reason.messageKey)}` : null}
		</p>
	) : null;
	return { actionMenu, actionError };
}
