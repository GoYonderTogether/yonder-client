import type { ProviderList } from "@yonder/protocol";
import type { ModelChoice } from "@yonder/ui-data";

/** Native grants identify one account by its opaque endpoint. Account IDs stay on this device. */
export function subscriptionChoiceId(
	list: ProviderList | undefined,
	{ deviceId }: { deviceId?: string },
	{ accountId, modelId, botEndpointId }: Pick<ModelChoice, "accountId" | "modelId" | "botEndpointId">,
	status?: "online",
) {
	if (!accountId || !modelId || !botEndpointId || !deviceId) return;
	return list?.items.find(
		(row) =>
			row.scope === "user" &&
			row.origin === "device" &&
			row.protocol === "openai-responses" &&
			(row.target?.deviceId ?? row.deviceId) === deviceId &&
			(row.target?.endpointId ?? row.endpointId) === botEndpointId &&
			row.enabled &&
			(!status || row.deviceStatus === status) &&
			row.models.includes(modelId),
	)?.modelChoices?.[modelId];
}
