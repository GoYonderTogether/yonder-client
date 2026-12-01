import { ModelChoiceList } from "@yonder/ui-components";
import {
	defaultChoiceId,
	findModelChoice,
	type ModelChoice,
	modelChoices,
	useProviderActions,
	useProviders,
} from "@yonder/ui-data";
import { useTranslation } from "react-i18next";

export function FallbackModelSection({ localModels = [] }: { localModels?: readonly ModelChoice[] | undefined }) {
	const { t } = useTranslation();
	const providers = useProviders({ liveDevices: true });
	const actions = useProviderActions();
	const choices = modelChoices(providers.data);
	const current = defaultChoiceId(providers.data);
	const saved = actions.setDefault.isSuccess && !actions.setDefault.isPending;
	return (
		<ModelChoiceList
			name="fallback-model"
			choices={[...choices, ...localModels]}
			allowDevice={false}
			value={findModelChoice(choices, current)?.id ?? ""}
			busy={actions.setDefault.isPending}
			footer={
				actions.setDefault.isError || providers.isError ? (
					<span role="alert" className="text-[var(--color-danger)]">
						{t(providers.isError ? "app.loadFailed" : "models.modelSaveFailed")}
					</span>
				) : saved ? (
					<span role="status">{t("models.saved")}</span>
				) : providers.isLoading ? (
					<span role="status">{t("app.loading")}</span>
				) : undefined
			}
			onSelect={(id) => actions.setDefault.mutate(id)}
		/>
	);
}
