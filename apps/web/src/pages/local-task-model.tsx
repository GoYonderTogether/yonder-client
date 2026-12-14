import type { ModelEffort } from "@yonder/protocol";
import { Button, Checkbox, EmptyState } from "@yonder/ui-components";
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
	onSave: (choice: LocalChatGptChoice, effort: ModelEffort | null, shareWithBot: boolean) => void;
}) {
	const { t } = useTranslation();
	const [value, setValue] = useState<string | undefined>(task?.choiceId);
	const [effort, setEffort] = useState<ModelEffort | null>(task?.effort ?? null);
	const [failed, setFailed] = useState(false);
	const [share, setShare] = useState(task?.shareWithBot === true);
	const last = task?.messages.at(-1);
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
			<Checkbox checked={share} onChange={(event) => setShare(event.currentTarget.checked)}>
				<span className="block text-body text-[var(--color-text-primary)]">{t("tasks.localShare")}</span>
				{t(last?.completedWith && !last.shared ? "tasks.localShareCurrent" : "tasks.localShareNext")}
			</Checkbox>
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
						onSave(choice, resolved, share);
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
