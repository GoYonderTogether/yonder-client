import {
	findModelChoice,
	modelChoices,
	useProviders,
	useTaskSessionModel,
	useTaskSessionModelActions,
} from "@yonder/ui-data";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ModelPicker } from "../app/model-picker.tsx";
import { useScopedNotice } from "../features/shared/notice.tsx";

export function ItemModelPicker({ itemId }: { itemId: string }) {
	const { t } = useTranslation();
	const providers = useProviders({ liveDevices: true });
	const current = useTaskSessionModel(itemId);
	const { save } = useTaskSessionModelActions(itemId);
	const feedback = useScopedNotice(`item-model:${itemId}`);
	useEffect(() => {
		if (save.isError) feedback.show({ key: "save", text: t("models.modelSaveFailed"), tone: "error" });
		else feedback.dismiss("save");
	}, [feedback, save.isError, t]);
	const model = current.data;
	const retryModel = current.isError && !model?.effective?.model;
	const retryProviders = providers.isError && !providers.data;
	if (retryModel || retryProviders)
		return (
			<button
				type="button"
				className="h-[var(--composer-button-size)] truncate text-caption text-[var(--color-accent-text)]"
				disabled={(retryModel && current.isFetching) || (retryProviders && providers.isFetching)}
				onClick={() => {
					if (retryModel) void current.refetch();
					if (retryProviders) void providers.refetch();
				}}
			>
				{t("models.retryTaskModel")}
			</button>
		);
	if (model !== undefined && !model?.effective?.model)
		return (
			<span role="status" className="truncate text-caption text-[var(--color-text-secondary)]">
				{t("models.taskModelUnavailable")}
			</span>
		);
	if (!model || !providers.data)
		return (
			<span role="status" className="text-caption text-[var(--color-text-secondary)]">
				{t("app.loading")}
			</span>
		);
	const choices = modelChoices(providers.data, t("models.smart"));
	const allowed = model.allowedModelChoices?.map((id) => findModelChoice(choices, id)?.id ?? id);
	const eligible = choices.filter((choice) => choice.usable && (!allowed || allowed.includes(choice.id)));
	const selected = findModelChoice(eligible, model.choice);
	const assigned = findModelChoice(eligible, model.assignedChoice);
	const effective =
		findModelChoice(choices, model.effectiveChoice) ??
		choices.find(
			(choice) => choice.providerId === model.effective.providerId && choice.modelId === model.effective.model,
		) ??
		selected ??
		(assigned?.usable ? assigned : undefined) ??
		findModelChoice(choices, model.effective.providerId);
	const effort =
		model.effectiveEffort === undefined ? (model.choice ? model.effort : model.assignedEffort) : model.effectiveEffort;

	return (
		<ModelPicker
			choices={eligible}
			choice={selected}
			effort={model.effort ?? null}
			effectiveName={effective?.name ?? t("models.smart")}
			effectiveEffort={effort ?? null}
			followLabel={t(assigned?.usable ? "models.taskModelAssigned" : "models.taskModelFollow")}
			busy={save.isPending}
			onChange={(next, effort) =>
				save.mutate(next && next.id === selected?.id ? { effort } : { choice: next?.id ?? null, effort })
			}
		/>
	);
}
