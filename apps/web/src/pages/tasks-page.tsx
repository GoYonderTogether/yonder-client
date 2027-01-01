import type { Member } from "@yonder/protocol";
import { EmptyState, IconButton, Segmented } from "@yonder/ui-components";
import type { useItemSession } from "@yonder/ui-data";
import { ListFrame, PageFrame } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router";
import { isLocalTaskId, NEW_LOCAL_TASK } from "../lib/local-task-route.ts";
import { ItemDetailPage } from "./items-detail.tsx";
import { LocalTaskPage } from "./local-task-page.tsx";
import { WatchesTab } from "./watches-tab.tsx";
export function TasksList({
	onOpenItem,
	onAddGoal,
	onManage,
}: {
	onOpenItem: (id: string) => void;
	onAddGoal: () => void;
	onManage: () => void;
}) {
	const { t } = useTranslation();
	const [ended, setEnded] = useState(false);
	const segment = ended ? "ended" : "ongoing";
	return (
		<ListFrame
			edgeFade
			scrollKey={segment}
			title={
				<Segmented
					size="page"
					aria-label={t("nav.tasks")}
					options={[
						{ value: "ongoing", label: t("tasks.watchGoals") },
						{ value: "ended", label: t("tasks.planEnded") },
					]}
					value={segment}
					onChange={(value) => setEnded(value === "ended")}
				/>
			}
			action={
				<IconButton size="sm" aria-label={t("tasks.create")} onClick={onAddGoal}>
					<Plus size={ICON_SIZE.lg} strokeWidth={ICON_STROKE.normal} aria-hidden />
				</IconButton>
			}
		>
			<div className="mx-auto w-full max-w-[var(--width-reading)] [--color-bg-card:var(--color-bg-chrome)]">
				<WatchesTab ended={ended} onRestore={setEnded} onManage={onManage} onOpenItem={onOpenItem} />
			</div>
		</ListFrame>
	);
}

export function TaskPage({
	taskId,
	session,
	readOnly,
	contacts,
	disconnected,
	readActive,
	onOpenConversation,
}: {
	taskId: string;
	session: ReturnType<typeof useItemSession>;
	readOnly?: boolean;
	contacts?: readonly Member[] | undefined;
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
			readOnly={readOnly}
			contacts={contacts}
			disconnected={disconnected}
			readActive={readActive}
			onOpenConversation={onOpenConversation}
		/>
	);
}
