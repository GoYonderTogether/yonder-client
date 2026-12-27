import { EmptyState, IconButton } from "@yonder/ui-components";
import type { useItemSession } from "@yonder/ui-data";
import { ListFrame, PageFrame } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router";
import { isLocalTaskId, NEW_LOCAL_TASK } from "../lib/local-task-route.ts";
import { ItemDetailPage } from "./items-detail.tsx";
import { LocalTaskPage } from "./local-task-page.tsx";
import { WatchesTab } from "./watches-tab.tsx";
export function TasksList({
	active,
	onOpenItem,
	onAddGoal,
	onManage,
}: {
	active?: boolean;
	onOpenItem: (id: string) => void;
	onAddGoal: () => void;
	onManage: () => void;
}) {
	const { t } = useTranslation();
	return (
		<ListFrame
			edgeFade
			title={t("nav.tasks")}
			action={
				<IconButton size="sm" aria-label={t("tasks.create")} onClick={onAddGoal}>
					<Plus size={ICON_SIZE.lg} strokeWidth={ICON_STROKE.normal} aria-hidden />
				</IconButton>
			}
		>
			<div className="mx-auto w-full max-w-[var(--width-reading)]">
				<WatchesTab active={active} onManage={onManage} onOpenItem={onOpenItem} />
			</div>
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
	taskId: string;
	session: ReturnType<typeof useItemSession>;
	disconnected: boolean;
	readActive: boolean;
	onOpenConversation: (id: string) => void;
}) {
	const { t } = useTranslation();
	if (taskId === NEW_LOCAL_TASK) return <Navigate to="/tasks/new" replace />;
	if (isLocalTaskId(taskId)) return <LocalTaskPage id={taskId} />;
	if (taskId === "new")
		return (
			<PageFrame title={<h1 className="truncate">{t("tasks.newItemHeading")}</h1>} titleAlign="start">
				<div className="flex flex-1 items-center justify-center">
					<EmptyState title={t("chat.emptyTitle")} />
				</div>
			</PageFrame>
		);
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
}
