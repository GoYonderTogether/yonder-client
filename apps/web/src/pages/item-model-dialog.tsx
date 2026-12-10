import type { ItemDetail, TaskSessionModel } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import {
	findModelChoice,
	type ModelChoice,
	modelChoices,
	useProviders,
	useTaskSessionModel,
	useTaskSessionModelActions,
} from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { ModelChoiceList, ModelEffortField } from "../features/shared/index.ts";
import { useLocalChatGptChoices } from "../lib/local-chatgpt-choices.ts";

export function ItemModelDialog({ item, onClose }: { item: ItemDetail; onClose: () => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const providers = useProviders({ liveDevices: true });
	const localModels = useLocalChatGptChoices();
	const current = useTaskSessionModel(item.id);
	const { save } = useTaskSessionModelActions(item.id);
	const choices = modelChoices(providers.data);
	const model = current.data;
	const allowed = model?.allowedModelChoices?.map((id) => findModelChoice(choices, id)?.id ?? id);
	const selected = findModelChoice(choices, model?.choice);
	const eligible = choices.filter((choice) => !allowed || allowed.includes(choice.id));
	const assignment = findModelChoice(eligible, model?.assignedChoice);
	const assigned = assignment?.usable ? assignment : undefined;
	const assignedEffort = model?.assignedEffort;
	const inherited =
		model?.choice && assigned
			? modelLabel(assigned.name, assignedEffort ? t(`models.effort.${assignedEffort}`) : undefined)
			: model?.choice
				? undefined
				: taskModelSummary(model, choices, t);
	return (
		<Overlay open onClose={onClose} title={t("models.taskModel")} mode={mode} size="small" closeLabel={t("app.close")}>
			<div className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-4)]">
				{current.isError || providers.isError ? (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{t("app.loadFailed")}
					</p>
				) : !model ? (
					<p role="status" className="text-caption text-[var(--color-text-secondary)]">
						{t("app.loading")}
					</p>
				) : (
					<>
						<ModelChoiceList
							name={`item-model-${item.id}`}
							followValue=""
							followTitle={t(assigned ? "models.taskModelAssigned" : "models.taskModelFollow")}
							followSubtitle={inherited}
							choices={[...eligible, ...localModels]}
							value={selected && eligible.includes(selected) ? selected.id : ""}
							busy={save.isPending}
							footer={
								save.isError ? (
									<span role="alert" className="text-[var(--color-danger)]">
										{t("models.modelSaveFailed")}
									</span>
								) : save.isSuccess ? (
									<span role="status">{t("models.saved")}</span>
								) : undefined
							}
							onSelect={(choice) => save.mutate({ choice: choice || null, effort: null })}
						/>
						<ModelEffortField
							efforts={selected && eligible.includes(selected) ? selected.efforts : undefined}
							value={model.effort ?? null}
							disabled={save.isPending || !selected?.usable}
							onChange={(effort) => save.mutate({ effort })}
						/>
					</>
				)}
			</div>
		</Overlay>
	);
}

export function ItemModelMenuButton({
	itemId,
	enabled,
	onOpen,
}: {
	itemId: string;
	enabled: boolean;
	onOpen: () => void;
}) {
	const { t } = useTranslation();
	const providers = useProviders({ enabled });
	const model = useTaskSessionModel(enabled ? itemId : null);
	const summary = taskModelSummary(model.data, modelChoices(providers.data), t);
	return (
		<Button variant="secondary" size="sm" onClick={onOpen}>
			{t("models.taskModel")}
			{summary ? (
				<span className="ml-[var(--spacing-2)] max-w-[20ch] truncate text-caption text-[var(--color-text-secondary)]">
					{summary}
				</span>
			) : null}
		</Button>
	);
}

function taskModelSummary(
	model: TaskSessionModel | undefined,
	choices: readonly ModelChoice[],
	t: ReturnType<typeof useTranslation>["t"],
): string | undefined {
	if (!model) return undefined;
	const effective =
		findModelChoice(choices, model.effectiveChoice) ??
		choices.find(
			(choice) => choice.providerId === model.effective.providerId && choice.modelId === model.effective.model,
		) ??
		findModelChoice(choices, model.choice ?? model.assignedChoice ?? model.effective.providerId);
	const effort =
		model.effectiveEffort === undefined ? (model.choice ? model.effort : model.assignedEffort) : model.effectiveEffort;
	return modelLabel(effective?.name ?? model.effective.model, effort ? t(`models.effort.${effort}`) : undefined);
}

function modelLabel(name: string, effort: string | undefined): string {
	return effort ? `${name} · ${effort}` : name;
}
