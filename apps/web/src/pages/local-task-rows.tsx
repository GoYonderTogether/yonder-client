import { ListRow } from "@yonder/ui-components";
import { ConfirmDialog } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { type LocalTask, useLocalTaskHistory } from "../lib/local-task-history.ts";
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
	const { t } = useTranslation();
	const navigate = useNavigate();
	const [remove, setRemove] = useState<LocalTask | null>(null);
	const [error, setError] = useState(false);
	return (
		<>
			<ItemsList
				selectedItemId={selectedItemId}
				onOpen={onOpen}
				localItems={tasks.map((task) => ({
					startedAt: task.updatedAt ?? new Date(0).toISOString(),
					row: (
						<ListRow
							key={task.id}
							title={task.title}
							subtitle={task.messages.at(-1)?.completedWith ? task.messages.at(-1)?.content : task.modelName}
							selected={task.id === selectedItemId}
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
					),
				}))}
			/>
			{remove && history && context ? (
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
							if (remove.id === selectedItemId) navigate("/tasks", { replace: true });
						} catch {
							setError(true);
						}
					}}
				/>
			) : null}
		</>
	);
}
