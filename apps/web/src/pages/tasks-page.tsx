import { EmptyState, Segmented, TaskGlyph } from "@yonder/ui-components";
import type { useItemSession } from "@yonder/ui-data";
import { ListFrame, PageFrame } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { localFilesSupported } from "../lib/local-files.ts";
import { isLocalTaskId, NEW_LOCAL_TASK } from "../lib/local-task-route.ts";
import { ItemDetailPage } from "./items-detail.tsx";
import { ItemsList } from "./items-list.tsx";
import { LocalTaskPage } from "./local-task-page.tsx";
import { LocalItemsList } from "./local-task-rows.tsx";
import { TaskActions } from "./task-actions.tsx";
import { WatchesTab } from "./watches-tab.tsx";

/**
 * 「任务 | 关注」 (tasks-redesign SPEC §3.2): the task tab is every finished or running piece of work,
 * the watch tab is what keeps running in the background — connectors, recurring plans and goals.
 * Desktop users can also create a local item with ChatGPT.
 */
export function TasksList({
	scheduled,
	selectedItemId = null,
	onChange,
	onOpenItem,
	onAddItem,
	onAddGoal,
}: {
	scheduled: boolean;
	selectedItemId?: string | null;
	onChange: (scheduled: boolean) => void;
	onOpenItem: (id: string) => void;
	/** 「+」 on 「事项」: the main Bot draft starts an item. */
	onAddItem: () => void;
	/** 「+」 on 「目标」: the main Bot draft starts a goal. */
	onAddGoal: () => void;
}) {
	const { t } = useTranslation();
	const ItemList = localFilesSupported() ? LocalItemsList : ItemsList;
	return (
		<ListFrame
			title={t("nav.tasks")}
			action={
				<TaskActions
					scheduled={scheduled}
					onAddItem={onAddItem}
					onAddGoal={onAddGoal}
					onAddLocal={() => onOpenItem(NEW_LOCAL_TASK)}
				/>
			}
			afterTopBar={
				<Segmented
					size="page"
					options={[
						{ value: "items", label: t("tasks.title") },
						{ value: "goals", label: t("tasks.goals") },
					]}
					value={scheduled ? "goals" : "items"}
					onChange={(value) => onChange(value === "goals")}
					aria-label={t("nav.tasks")}
				/>
			}
		>
			{scheduled ? (
				<div className="flex flex-col gap-[var(--spacing-4)]">
					<WatchesTab />
				</div>
			) : (
				<ItemList selectedItemId={selectedItemId} onOpen={onOpenItem} />
			)}
		</ListFrame>
	);
}

export function TaskPage({
	taskId,
	session,
	disconnected,
	readActive,
	onOpenConversation,
}: {
	taskId: string | null;
	session: ReturnType<typeof useItemSession>;
	disconnected: boolean;
	readActive: boolean;
	onOpenConversation: (id: string) => void;
}) {
	const { t } = useTranslation();
	if (taskId && isLocalTaskId(taskId)) return <LocalTaskPage id={taskId} />;
	if (taskId === "new")
		return (
			<PageFrame title={<h1 className="truncate">{t("tasks.newItemHeading")}</h1>} titleAlign="start">
				<div className="flex flex-1 items-center justify-center">
					<EmptyState title={t("chat.emptyTitle")} />
				</div>
			</PageFrame>
		);
	if (taskId)
		return (
			<ItemDetailPage
				key={taskId}
				itemId={taskId}
				session={session}
				disconnected={disconnected}
				readActive={readActive}
				onOpenConversation={onOpenConversation}
			/>
		);
	return (
		<PageFrame title={null}>
			<div className="flex flex-1 items-center justify-center">
				<EmptyState icon={<TaskGlyph size={24} />} title={t("tasks.selectItem")} />
			</div>
		</PageFrame>
	);
}
