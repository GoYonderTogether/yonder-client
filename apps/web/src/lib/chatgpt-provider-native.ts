import { useData, useProviderActions, useSceneActions } from "@yonder/ui-data";
import { useMemo } from "react";
import type { MeSectionPageProps } from "../features/me/index.ts";
import { promoteSubscription } from "./chatgpt-primary.ts";
import { notifyDeviceModelEndpointsChanged } from "./device-model-native.ts";
import { waitForDeviceModelScope } from "./device-model-runtime.tsx";
import { localFilesSupported, useLocalFilesContext } from "./local-files.ts";

type Adapter = NonNullable<MeSectionPageProps["chatGptProvider"]>;
const listeners = new Set<(scope: string, proxy?: string | null) => void>();
const modelRequests = new Map<string, ReturnType<Adapter["models"]>>();

export function notifyChatGptProviderChanged(scope: string, proxy?: string | null) {
	for (const listener of listeners) listener(scope, proxy);
	notifyDeviceModelEndpointsChanged();
}

export function useChatGptProvider(): MeSectionPageProps["chatGptProvider"] {
	const context = useLocalFilesContext();
	const { api } = useData();
	const saveScene = useSceneActions().save.mutateAsync;
	const saveOrder = useProviderActions().setDefaultOrder.mutateAsync;
	return useMemo(() => {
		if (!context || !localFilesSupported()) return undefined;
		const scope = `${context.ownerId}:${context.deviceId}:${context.sessionId}`;
		const call = async <T>(command: string, args: Record<string, unknown> = {}) => {
			const { invoke } = await import("@tauri-apps/api/core");
			return invoke<T>(`chatgpt_provider_${command}`, { context, ...args });
		};
		const change = async <T>(command: string, args?: Record<string, unknown>) => {
			try {
				return await call<T>(command, args);
			} finally {
				notifyChatGptProviderChanged(scope);
			}
		};
		return {
			scope,
			deviceId: context.deviceId,
			proxy: {
				read: () => call("proxy_read"),
				test: (proxy) => call("proxy_test", { proxy }),
				async save(proxy) {
					await call("proxy_save", { proxy });
					notifyChatGptProviderChanged(scope, proxy);
				},
			},
			async read() {
				await waitForDeviceModelScope();
				return call("read");
			},
			subscribe(onChanged) {
				const listener = (current: string, proxy?: string | null) => {
					if (scope === current) onChanged(proxy);
				};
				listeners.add(listener);
				return () => void listeners.delete(listener);
			},
			authorize: (accountId, details) => change("authorize", { accountId, details }),
			cancel: () => call("cancel"),
			save: (settings) => change("save", { settings }),
			share: (accountId, model) => change("share", { accountId, model }),
			setEffort: (accountId, model, effort) => change("set_effort", { accountId, model, effort }),
			async makePrimary(accountId, model, signal) {
				await promoteSubscription({
					signal,
					accountId,
					model,
					deviceId: context.deviceId,
					read: () => call("read"),
					providers: () => api.providers(),
					chat: async () => (await api.scenes()).scenes.find((entry) => entry.scene === "chat"),
					saveChat: (modelOrder) => saveScene({ scene: "chat", body: { modelOrder } }),
					saveOrder,
				});
			},
			disconnect: (accountId) => change("disconnect", { accountId }),
			test: (accountId, model) => change("test", { accountId, model }),
			models(accountId) {
				const key = `${scope}:${accountId}`;
				const existing = modelRequests.get(key);
				if (existing) return existing;
				const request = change<Awaited<ReturnType<Adapter["models"]>>>("models", { accountId }).finally(() =>
					modelRequests.delete(key),
				);
				modelRequests.set(key, request);
				return request;
			},
			async remove() {
				try {
					await call("delete");
				} catch (cause) {
					if (cause === "revocation_unconfirmed") notifyChatGptProviderChanged(scope, null);
					throw cause;
				}
				notifyChatGptProviderChanged(scope, null);
			},
			// The subscription's own remaining quota, read from ChatGPT instead of opening a page.
			quota: (accountId) => call("quota", { accountId }),
		};
	}, [context, api, saveOrder, saveScene]);
}
