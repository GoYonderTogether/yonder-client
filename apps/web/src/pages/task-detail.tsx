import type { ItemDetail } from "@yonder/protocol";
import { Disclosure, FileTypeIcon, IconButton, Menu, type MenuItem, TaskIcon } from "@yonder/ui-components";
import { ApiError, useBotStatus, useItemActions } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Ellipsis } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { activityIcon, activityPreview, activitySince, activityState } from "./bot-status/activity-item.ts";
import { ActivityMeta } from "./bot-status/item-groups.tsx";
import { groupItems } from "./item-groups.ts";
import { itemUpdatedAt } from "./item-updates.ts";
import { itemActions } from "./items-format.ts";
import { memoryFileRoute, useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import { pathLastSegment } from "./memory/memory-view.ts";
import { messagePreview } from "./message-preview.ts";

export function TaskChatHeader({
	item,
	title,
	action,
	subtitle,
}: {
	item: ItemDetail;
	title?: ReactNode;
	action?: ReactNode;
	subtitle?: ReactNode;
}) {
	const { t } = useTranslation();
	const name = activityPreview(item.briefTitle?.trim() || messagePreview(item.title)) || t("tasks.itemHeading");
	return (
		<header
			data-task-chat
			className="mx-auto flex w-full max-w-[840px] shrink-0 items-center gap-[var(--spacing-3)] border-b border-[var(--color-border-subtle)] px-[var(--spacing-4)] py-[var(--spacing-3)] sm:px-[var(--spacing-8)]"
		>
			<span className="grid size-11 shrink-0 place-items-center rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)]">
				<TaskIcon title={name} iconId={activityIcon(item)} variant="soft" />
			</span>
			<div className="flex min-w-0 flex-1 flex-col gap-[var(--spacing-1)]">
				{title ?? (
					<h2
						title={item.briefTitle ? item.title : undefined}
						className="line-clamp-2 text-h3 font-semibold wrap-anywhere"
					>
						{name}
					</h2>
				)}
				<ActivityMeta item={item} />
				{subtitle}
			</div>
			{action}
		</header>
	);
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

export function RelatedActivity({
	item,
	overview,
	hasContent,
}: {
	item: ItemDetail;
	overview: boolean;
	hasContent: boolean;
}) {
	const { t, i18n } = useTranslation();
	const location = useLocation();
	const listId = useId();
	const [expanded, setExpanded] = useState<boolean>();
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
	const open =
		expanded ??
		(overview || !hasContent || [item, ...rows].some((row) => row.state === "waiting_user" || row.state === "failed"));
	const date = new Intl.DateTimeFormat(i18n.language, {
		month: "numeric",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
	return (
		<section>
			<h3>
				<Disclosure
					label={t("tasks.activityHistory")}
					summary={rows.length}
					expanded={open}
					controls={listId}
					onToggle={() => setExpanded(!open)}
				/>
			</h3>
			<ul id={listId} hidden={!open} className="divide-y divide-[var(--color-border-subtle)]">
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

// Controls always address an individual execution, never an aggregate overview.
export function useItemControls(
	item: ItemDetail | undefined,
	disconnected: boolean,
	intake: boolean,
	onRecord?: () => void,
) {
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
	if (onRecord) options.push({ id: "record", label: t("records.detail") });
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
					if (id === "record") return onRecord?.();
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
