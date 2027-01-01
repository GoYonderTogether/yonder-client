import type { ModelEffort, ProviderList } from "@yonder/protocol";

export interface ModelChoice {
	id: string;
	name: string;
	source: "platform" | "own" | "device" | "local";
	providerName?: string;
	/** Local subscription metadata. Never sent as a model choice to the gateway. */
	accountId?: string;
	botEndpointId?: string;
	grantedModelId?: string;
	providerId?: string;
	modelId?: string;
	/** An older provider-wide setting resolves to this row. */
	providerDefault?: boolean;
	deviceName?: string;
	deviceStatus?: "online" | "offline";
	efforts?: readonly ModelEffort[];
	usable: boolean;
}

function supportedEfforts(efforts: readonly string[] | undefined): ModelEffort[] | undefined {
	return efforts?.filter(
		(effort): effort is ModelEffort =>
			effort === "off" || effort === "low" || effort === "medium" || effort === "high" || effort === "max",
	);
}

/** Official models first, then each provider's configured models. */
export function modelChoices(list: ProviderList | undefined, officialName = "小未"): ModelChoice[] {
	if (!list) return [];
	const preferred = list.baselineChoice ?? list.platformModels.find((model) => model.isDefault && model.enabled)?.id;
	const platform = list.platformModels
		.filter((model) => model.enabled)
		.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred))
		.map<ModelChoice>((model) => ({
			id: model.id,
			name: officialName,
			source: "platform",
			usable: true,
			...(model.efforts ? { efforts: model.efforts } : {}),
		}));
	const own = list.items
		.filter((provider) => provider.scope === "user")
		.flatMap((provider): ModelChoice[] => {
			const source = provider.origin === "device" ? "device" : "own";
			const attributes = {
				source,
				providerId: provider.id,
				...(provider.deviceName ? { deviceName: provider.deviceName } : {}),
				...(provider.origin === "device" ? { deviceStatus: provider.deviceStatus ?? "offline" } : {}),
				usable:
					provider.enabled &&
					(provider.keyConfigured ||
						(provider.origin === "device" && Boolean(provider.target?.endpointId ?? provider.endpointId))) &&
					provider.models.length > 0 &&
					(provider.origin !== "device" || provider.deviceStatus === "online"),
			} as const;
			if (!provider.modelChoices) {
				return [{ ...attributes, id: provider.id, name: provider.name }];
			}
			const defaultModel = provider.defaultModel ?? provider.models[0];
			return provider.models.flatMap((modelId) => {
				const id = provider.modelChoices?.[modelId];
				if (!id) return [];
				const metadata = provider.metadata?.[modelId];
				const efforts = supportedEfforts(metadata?.efforts);
				return [
					{
						...attributes,
						id,
						name: metadata?.name?.trim() || modelId,
						providerName: provider.name,
						modelId,
						providerDefault: modelId === defaultModel,
						...(efforts ? { efforts } : {}),
					},
				];
			});
		});
	return [...platform, ...own];
}

/** Finds a concrete model, including settings saved before providers exposed exact choice IDs. */
export function findModelChoice(choices: readonly ModelChoice[], id?: string | null): ModelChoice | undefined {
	if (!id) return undefined;
	return (
		choices.find((choice) => choice.id === id) ??
		choices.find((choice) => choice.providerId === id && choice.providerDefault)
	);
}

/** The choice the account answers with by default, if the list says which. */
export function defaultChoiceId(list: ProviderList | undefined): string | null {
	if (!list) return null;
	if (list.defaultChoice) return list.defaultChoice;
	const own = list.items.find((provider) => provider.scope === "user" && provider.isDefault);
	if (own) return own.id;
	return list.platformModels.find((model) => model.isDefault && model.enabled)?.id ?? null;
}

/** Converts the legacy single choice to a one-item order until the owner edits it. */
export function orderedModelIds(
	choices: readonly ModelChoice[],
	order: readonly string[] | null | undefined,
	primary?: string | null,
): string[] {
	return [...new Set((order ?? (primary ? [primary] : [])).map((id) => findModelChoice(choices, id)?.id ?? id))];
}
