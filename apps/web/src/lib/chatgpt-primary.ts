import type { ProviderList, SceneModel } from "@yonder/protocol";
import { defaultChoiceId, modelChoices, orderedModelIds } from "@yonder/ui-data";
import type { ChatGptProvider } from "../features/me/components/chatgpt-provider-settings.ts";

export async function promoteSubscription(input: {
	signal?: AbortSignal | undefined;
	accountId: string;
	model: string;
	deviceId: string;
	read(): Promise<ChatGptProvider | null>;
	providers(): Promise<ProviderList>;
	chat(): Promise<SceneModel | undefined>;
	saveChat(order: string[]): Promise<SceneModel>;
	saveOrder(order: string[]): Promise<ProviderList>;
}) {
	const { accountId, model, deviceId } = input;
	async function approvedEndpoint() {
		const account = (await input.read())?.accounts.find((account) => account.id === accountId);
		if (account?.status !== "connected" || account.botModel !== model || !account.botEndpointId)
			throw new Error("primary_failed");
		return account.botEndpointId;
	}
	const endpoint = await approvedEndpoint();
	function choice(list: ProviderList) {
		const provider = list.items.find(
			(row) =>
				row.scope === "user" &&
				row.origin === "device" &&
				row.protocol === "openai-responses" &&
				(row.target?.deviceId ?? row.deviceId) === deviceId &&
				(row.target?.endpointId ?? row.endpointId) === endpoint,
		);
		return provider?.enabled && provider.deviceStatus === "online" && provider.models.includes(model)
			? provider.modelChoices?.[model]
			: undefined;
	}

	// The device sync and the relay's online announcement arrive separately.
	for (let attempt = 0; attempt < 12; attempt++) {
		if (attempt) await new Promise((resolve) => setTimeout(resolve, Math.min(1000, 200 * attempt)));
		input.signal?.throwIfAborted();
		const list = await input.providers();
		const id = choice(list);
		if (!id) continue;
		if (endpoint !== (await approvedEndpoint())) break;
		const current = defaultChoiceId(list);
		const order = orderedModelIds(
			modelChoices(list),
			list.modelOrder,
			current === list.baselineChoice ? null : current,
		);
		input.signal?.throwIfAborted();
		// A previous attempt may have committed the order before an explicit chat override failed.
		const saved =
			list.modelOrder?.[0] === id && list.defaultChoice === id
				? list
				: await input.saveOrder([id, ...order.filter((other) => other !== id)]);
		if (saved.modelOrder?.[0] !== id || saved.defaultChoice !== id || choice(saved) !== id) break;
		const chat = await input.chat();
		if (!chat) break;
		const provider = saved.items.find((row) => row.modelChoices?.[model] === id);
		const effective = (scene: SceneModel) =>
			scene.effective.providerId === provider?.id && scene.effective.model === model;
		if (effective(chat)) return;
		// Explicit chat choices outrank the account order. Leave inherited scenes alone.
		if (!chat.choice && !chat.modelOrder?.length) break;
		const previous = orderedModelIds(modelChoices(saved), chat.modelOrder, chat.choice);
		if (endpoint !== (await approvedEndpoint())) break;
		input.signal?.throwIfAborted();
		const updated = await input.saveChat([id, ...previous.filter((other) => other !== id)]);
		if (updated.modelOrder?.[0] === id && effective(updated)) return;
		break;
	}
	throw new Error("primary_failed");
}
