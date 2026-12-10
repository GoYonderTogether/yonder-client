import type { ModelEffort } from "@yonder/protocol";
import { Button, EmptyState } from "@yonder/ui-components";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ModelChoiceList, ModelEffortField } from "../features/shared/index.ts";
import type { LocalChatGptChoice } from "../lib/local-chatgpt-choices.ts";
import type { LocalTask } from "../lib/local-task-history.ts";

export function LocalTaskModel({
	choices,
	task,
	onSave,
}: {
	choices: LocalChatGptChoice[];
	task?: LocalTask;
	onSave: (choice: LocalChatGptChoice, effort: ModelEffort | null) => void;
}) {
	const { t } = useTranslation();
	const [value, setValue] = useState<string | undefined>(task?.choiceId);
	const [effort, setEffort] = useState<ModelEffort | null>(task?.effort ?? null);
	const [failed, setFailed] = useState(false);
	const choice =
		choices.find((model) => model.id === value) ??
		(value === undefined ? choices.find((model) => model.usable) : undefined);
	const resolved = effort && choice?.efforts?.includes(effort) ? effort : null;
	if (choices.length === 0) return <EmptyState title={t("tasks.localNoModels")} />;
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<ModelChoiceList
				name="local-task-model"
				choices={choices}
				allowLocal
				value={choice?.id ?? ""}
				onSelect={(id) => {
					setValue(id);
					setEffort(null);
					setFailed(false);
				}}
			/>
			<ModelEffortField efforts={choice?.efforts} value={resolved} onChange={setEffort} />
			{failed ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("tasks.localStorageFailed")}
				</p>
			) : null}
			<Button
				variant="primary"
				className="self-end"
				disabled={!choice?.usable}
				onClick={() => {
					if (!choice?.usable) return;
					try {
						onSave(choice, resolved);
					} catch {
						setFailed(true);
					}
				}}
			>
				{t(task ? "app.save" : "tasks.create")}
			</Button>
		</div>
	);
}
