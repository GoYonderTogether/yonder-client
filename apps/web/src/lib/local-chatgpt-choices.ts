import type { ModelEffort } from "@yonder/protocol";
import type { ModelChoice } from "@yonder/ui-data";
import { useEffect, useMemo, useState } from "react";
import { useChatGptProvider } from "./chatgpt-provider-native.ts";

export type LocalChatGptChoice = ModelChoice & {
	accountId: string;
	modelId: string;
	nativeEfforts: Partial<Record<ModelEffort, string>>;
};

type Adapter = NonNullable<ReturnType<typeof useChatGptProvider>>;
type Provider = Awaited<ReturnType<Adapter["read"]>>;

const upstreamEffort: Record<string, ModelEffort | undefined> = {
	none: "off",
	low: "low",
	medium: "medium",
	high: "high",
	xhigh: "max",
};

const empty: LocalChatGptChoice[] = [];

export function useLocalChatGptChoices(enabled = true): LocalChatGptChoice[] {
	const native = useChatGptProvider();
	const adapter = enabled ? native : undefined;
	const [snapshot, setSnapshot] = useState<{ adapter: Adapter; provider: Provider }>();
	useEffect(() => {
		if (!adapter) return;
		let generation = 0;
		const upgraded = new Set<string>();
		const refresh = async () => {
			const attempt = ++generation;
			const provider = await adapter.read().catch(() => null);
			if (attempt !== generation) return;
			setSnapshot({ adapter, provider });
			for (const account of provider?.accounts ?? []) {
				if (
					account.status !== "needs_reauth" &&
					account.models.some((model) => model.efforts === undefined) &&
					!upgraded.has(account.id)
				) {
					upgraded.add(account.id);
					void adapter.models(account.id).catch(() => {});
				}
			}
		};
		const unsubscribe = adapter.subscribe(() => void refresh());
		void refresh();
		return () => {
			generation++;
			unsubscribe();
		};
	}, [adapter]);

	const provider = snapshot?.adapter === adapter ? snapshot?.provider : undefined;
	return useMemo(
		() =>
			provider?.accounts.flatMap((account, index) =>
				account.models.map((model) => {
					const nativeEfforts: LocalChatGptChoice["nativeEfforts"] = {};
					const efforts = (model.efforts ?? []).flatMap((wire) => {
						const effort = upstreamEffort[wire];
						if (!effort) return [];
						nativeEfforts[effort] = wire;
						return [effort];
					});
					return {
						id: `local:${account.id}:${model.id}`,
						name: model.label,
						source: "local",
						accountId: account.id,
						...(account.botModel ? { grantedModelId: account.botModel } : {}),
						...(account.botModel === model.id && account.botEndpointId ? { botEndpointId: account.botEndpointId } : {}),
						modelId: model.id,
						usable: account.status !== "needs_reauth",
						providerName:
							provider.accounts.length > 1 ? `${provider.name} · ${account.email ?? index + 1}` : provider.name,
						efforts,
						nativeEfforts,
					};
				}),
			) ?? empty,
		[provider],
	);
}
