import { ModelChoiceList, ModelOrderList } from "@yonder/ui-components";
import {
	defaultChoiceId,
	findModelChoice,
	type ModelChoice,
	modelChoices,
	orderedModelIds,
	useProviderActions,
	useProviders,
} from "@yonder/ui-data";
import { shellHaptic } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";

export function FallbackModelSection({ localModels = [] }: { localModels?: readonly ModelChoice[] | undefined }) {
	const { t } = useTranslation();
	const providers = useProviders({ liveDevices: true });
	const actions = useProviderActions();
	const choices = modelChoices(providers.data);
	const current = defaultChoiceId(providers.data);
	const ordered = providers.data?.modelOrder !== undefined;
	const action = ordered ? actions.setDefaultOrder : actions.setDefault;
	const saved = action.isSuccess && !action.isPending;
	const footer =
		action.isError || providers.isError ? (
			<span role="alert" className="text-[var(--color-danger)]">
				{t(providers.isError ? "app.loadFailed" : "models.modelSaveFailed")}
			</span>
		) : saved ? (
			<span role="status">{t("models.saved")}</span>
		) : providers.isLoading ? (
			<span role="status">{t("app.loading")}</span>
		) : undefined;
	if (ordered) {
		return (
			<ModelOrderList
				onDragStep={() => shellHaptic("selection")}
				choices={[...choices, ...localModels]}
				order={orderedModelIds(choices, providers.data?.modelOrder, current)}
				keepOne
				busy={actions.setDefaultOrder.isPending}
				footer={footer}
				onChange={(order) => actions.setDefaultOrder.mutateAsync(order)}
			/>
		);
	}
	return (
		<ModelChoiceList
			name="fallback-model"
			choices={[...choices, ...localModels]}
			allowDevice={false}
			value={findModelChoice(choices, current)?.id ?? ""}
			busy={actions.setDefault.isPending}
			footer={footer}
			onSelect={(id) => actions.setDefault.mutate(id)}
		/>
	);
}
