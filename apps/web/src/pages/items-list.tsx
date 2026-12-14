import type { Goal, ItemSummary } from "@yonder/protocol";
import {
	Button,
	EmptyState,
	InlineError,
	ListGroup,
	ListRow,
	ListValue,
	LoadingRow,
	type RowAction,
	TaskGlyph,
} from "@yonder/ui-components";
import { ApiError, useArchivedItems, useGoals, useItemListAction, useItems, useUnreadItems } from "@yonder/ui-data";
import { useSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Archive, ChevronDown, Pencil, Target, Trash2 } from "lucide-react";
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PendingRecordingsContext } from "../app/pending-recordings.ts";
import { GoalPanel } from "./goal-panel.tsx";
import { ItemActionDialog } from "./item-action-dialog.tsx";
import { groupItems, itemGroupKey } from "./items-format.ts";
import { ItemRow } from "./items-row.tsx";

type ItemTarget = { id: string; title: string; upcoming: boolean };

/** Older tasks start with a short preview. Archive pages load only when opened. */
export function ItemsList({
	selectedItemId = null,
	onOpen,
	localItems,
}: {
	selectedItemId?: string | null;
	onOpen: (id: string) => void;
	localItems?: { startedAt: string; row: ReactNode }[];
}) {
	const { t } = useTranslation();
	const [dialog, setDialog] = useState<(ItemTarget & { action: "rename" | "delete" }) | null>(null);
	const edit = useItemListAction();
	const query = useItems();
	const side = useSidePanel();
	const goals = (useGoals().data?.items ?? []).filter(
		(goal) => !goal.system && (goal.state === "active" || goal.state === "paused"),
	);
	const openGoal = (goal: Goal) =>
		side.open({
			key: `goal:${goal.id}`,
			title: goal.title,
			fillWorkspace: true,
			icon: <Target size={ICON_SIZE.sm} aria-hidden="true" />,
			content: <GoalPanel goalId={goal.id} />,
		});
	const { data: unreadItems } = useUnreadItems();
	const [showEarlier, setShowEarlier] = useState(false);
	const [showArchived, setShowArchived] = useState(false);
	const archivedQuery = useArchivedItems(showArchived);
	const archivedItems = useMemo(
		() => archivedQuery.data?.pages.flatMap((page) => page.items) ?? [],
		[archivedQuery.data],
	);
	const [now] = useState(() => new Date());
	const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
	const { recordings, confirm } = useContext(PendingRecordingsContext);
	const known = useMemo(() => new Set(items.map(({ id }) => id)), [items]);
	const pendingRecordings = recordings.filter(
		(recording) => !recording.taskConfirmed && (!recording.meetingId || !known.has(recording.meetingId)),
	);
	useEffect(() => {
		confirm(
			"taskConfirmed",
			recordings.flatMap(({ taskConfirmed, meetingId }) =>
				!taskConfirmed && meetingId && known.has(meetingId) ? [meetingId] : [],
			),
		);
	}, [confirm, known, recordings]);
	const groups = useMemo(() => {
		const ordered = localItems?.length
			? [...items, ...localItems].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
			: items;
		return groupItems(ordered, now, deviceZone());
	}, [items, localItems, now]);
	const more = useRef<HTMLDivElement>(null);
	const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
	const error =
		edit.error instanceof ApiError ? t(edit.error.messageKey) : edit.isError ? t("tasks.actionFailed") : null;

	function start(target: ItemTarget, action: "rename" | "delete") {
		edit.reset();
		setDialog({ ...target, action });
	}

	function rowActions(target: ItemTarget): RowAction[] {
		return [
			{
				label: t("tasks.itemRename"),
				icon: <Pencil size={ICON_SIZE.sm} aria-hidden />,
				onSelect: () => start(target, "rename"),
				disabled: edit.isPending,
			},
			{
				label: t("tasks.delete"),
				icon: <Trash2 size={ICON_SIZE.sm} aria-hidden />,
				tone: "danger",
				onSelect: () => start(target, "delete"),
				disabled: edit.isPending,
			},
		];
	}

	const row = (item: ItemSummary) => (
		<ItemRow
			key={item.id}
			item={item}
			selected={item.id === selectedItemId}
			unreadCount={item.id === selectedItemId ? 0 : unreadItems?.get(item.id)}
			actions={rowActions({ id: item.id, title: item.title, upcoming: false })}
			onOpen={() => onOpen(item.id)}
		/>
	);
	const loadMore = (onClick: () => void, disabled = false) => (
		<li>
			<Button
				block
				size="sm"
				variant="ghost"
				className="min-h-[var(--row-height)] text-[var(--color-text-secondary)]"
				disabled={disabled}
				onClick={onClick}
			>
				<ChevronDown size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} aria-hidden />
				{t("tasks.itemsLoadMore")}
			</Button>
		</li>
	);
	function feedback(result: typeof query) {
		if (result.isLoading) return <LoadingRow as="li" label={t("tasks.itemsLoading")} />;
		if (!result.isError || result.data) return null;
		return (
			<InlineError as="li" onRetry={() => void result.refetch()} retryLabel={t("app.retry")}>
				{result.error instanceof ApiError ? t(result.error.messageKey) : t("app.loadFailed")}
			</InlineError>
		);
	}
	const status = feedback(query);
	// Older items load as the end of the list comes near; a day boundary is not a page boundary.
	useEffect(() => {
		const element = more.current;
		if (!element || !hasNextPage || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
			},
			{ rootMargin: "400px" },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [hasNextPage, isFetchingNextPage, fetchNextPage]);

	return (
		<div className="flex flex-col gap-[var(--spacing-4)] py-[var(--spacing-3)]">
			{goals.length ? (
				<ListGroup title={t("tasks.watchGoals")}>
					{goals.map((goal) => (
						<ListRow
							key={goal.id}
							title={goal.title}
							subtitle={goal.state === "paused" ? t("tasks.paused") : undefined}
							leading={<Target size={ICON_SIZE.sm} aria-hidden="true" />}
							onClick={() => openGoal(goal)}
						/>
					))}
				</ListGroup>
			) : null}
			{pendingRecordings.length ? (
				<ListGroup>
					{pendingRecordings.map((recording) => (
						<ListValue
							key={recording.id}
							title={recording.title || t("meetingRecorder.defaultTitle")}
							value={<span role="status">{t(`meetingRecorder.upload.${recording.state}`)}</span>}
							tone={recording.state === "failed" ? "danger" : "default"}
						/>
					))}
				</ListGroup>
			) : null}
			{error && !dialog ? <InlineError className="px-[var(--spacing-4)]">{error}</InlineError> : null}
			{status ? <ListGroup>{status}</ListGroup> : null}
			{!query.isLoading &&
			!query.isError &&
			items.length === 0 &&
			!goals.length &&
			!localItems?.length &&
			!pendingRecordings.length ? (
				<EmptyState
					icon={<TaskGlyph size={ICON_SIZE.lg} />}
					title={t("tasks.emptyTitle")}
					body={t("tasks.itemsEmptyBody")}
				/>
			) : null}
			{groups.map((section) => {
				const earlier = section.group === "earlier";
				const shown = earlier && !showEarlier ? section.items.slice(0, EARLIER_PREVIEW) : section.items;
				return (
					<ListGroup key={section.group} title={t(itemGroupKey(section.group))}>
						{shown.map((item) => ("row" in item ? item.row : row(item)))}
						{shown.length < section.items.length ? loadMore(() => setShowEarlier(true)) : null}
					</ListGroup>
				);
			})}
			<div ref={more} aria-hidden className="h-[1px]" />
			<ListGroup>
				<ListRow
					title={t("tasks.itemsArchived")}
					leading={<Archive size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />}
					aria-expanded={showArchived}
					chevron
					className="aria-expanded:[&>svg]:rotate-90 [&>svg]:motion-safe:transition-transform"
					onClick={() => setShowArchived(!showArchived)}
				/>
				{showArchived ? (
					<>
						{feedback(archivedQuery)}
						{archivedQuery.isSuccess && archivedItems.length === 0 ? (
							<EmptyState variant="inline" as="li" title={t("tasks.itemsArchivedEmpty")} />
						) : null}
						{archivedItems.map(row)}
						{archivedQuery.hasNextPage
							? loadMore(() => void archivedQuery.fetchNextPage(), archivedQuery.isFetchingNextPage)
							: null}
					</>
				) : null}
			</ListGroup>
			{dialog ? (
				<ItemActionDialog
					key={`${dialog.id}:${dialog.action}`}
					initialTitle={dialog.title}
					action={dialog.action}
					upcoming={dialog.upcoming}
					busy={edit.isPending}
					error={error}
					onClose={() => {
						if (edit.isPending) return;
						edit.reset();
						setDialog(null);
					}}
					onConfirm={async (title) => {
						try {
							await edit.mutateAsync(
								title === undefined ? { ...dialog, remove: true } : { ...dialog, patch: { title } },
							);
							setDialog(null);
						} catch {
							// The dialog shows the mutation error and keeps the input available.
						}
					}}
				/>
			) : null}
		</div>
	);
}

/** How many 更早 items are visible before the group is expanded. */
const EARLIER_PREVIEW = 5;

/** The device's zone, so "today" is the reader's today rather than the server's. */
function deviceZone(): string | undefined {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
	} catch {
		return undefined;
	}
}
