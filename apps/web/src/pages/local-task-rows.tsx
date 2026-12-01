import { ListGroup, ListRow, TaskGlyph } from "@yonder/ui-components";
import { ConfirmDialog } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import type { LocalFilesContext } from "../lib/local-files.ts";
import { type LocalTask, type LocalTaskHistory, useLocalTaskHistory } from "../lib/local-task-history.ts";
import { clearLocalTaskActivity, stopLocalTask } from "../lib/local-task-run.ts";
import { ItemsList } from "./items-list.tsx";

export function LocalItemsList({
	selectedItemId,
	onOpen,
}: {
	selectedItemId: string | null;
	onOpen: (id: string) => void;
}) {
	const { tasks, history, context } = useLocalTaskHistory();
	return (
		<ItemsList
			selectedItemId={selectedItemId}
			onOpen={onOpen}
			localItems={
				history && context && tasks.length ? (
					<LocalTaskRows
						context={context}
						history={history}
						tasks={tasks}
						selectedId={selectedItemId}
						onOpen={onOpen}
					/>
				) : null
			}
		/>
	);
}

function LocalTaskRows({
	context,
	history,
	tasks,
	selectedId,
	onOpen,
}: {
	context: LocalFilesContext;
	history: LocalTaskHistory;
	tasks: LocalTask[];
	selectedId: string | null;
	onOpen: (id: string) => void;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const [remove, setRemove] = useState<LocalTask | null>(null);
	const [error, setError] = useState(false);
	return (
		<>
			<ListGroup title={t("tasks.localHeading")}>
				{tasks.map((task) => (
					<ListRow
						key={task.id}
						leading={<TaskGlyph size={ICON_SIZE.md} />}
						title={task.title}
						subtitle={task.modelName}
						selected={task.id === selectedId}
						onClick={() => onOpen(task.id)}
						actions={[
							{
								label: t("tasks.delete"),
								icon: <Trash2 size={ICON_SIZE.sm} />,
								tone: "danger",
								onSelect: () => {
									setError(false);
									setRemove(task);
								},
							},
						]}
					/>
				))}
			</ListGroup>
			{remove ? (
				<ConfirmDialog
					open
					title={t("tasks.deleteTitle", { title: remove.title })}
					body={t("tasks.deleteIrreversible")}
					error={error ? t("tasks.localStorageFailed") : null}
					confirmLabel={t("tasks.delete")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					onCancel={() => setRemove(null)}
					onConfirm={() => {
						try {
							history.update(remove.id, () => undefined);
							void stopLocalTask(context, remove.id);
							clearLocalTaskActivity(context, remove.id);
							setRemove(null);
							if (remove.id === selectedId) navigate("/tasks", { replace: true });
						} catch {
							setError(true);
						}
					}}
				/>
			) : null}
		</>
	);
}
