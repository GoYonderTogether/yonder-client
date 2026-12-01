import type { MeSectionPageProps } from "@yonder/feature-me";
import { useMemo } from "react";
import { waitForDeviceModelScope } from "./device-model-runtime.tsx";
import { localFilesSupported, useLocalFilesContext } from "./local-files.ts";

const listeners = new Set<(scope: string) => void>();

export function useChatGptProvider(): MeSectionPageProps["chatGptProvider"] {
	const context = useLocalFilesContext();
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
				for (const listener of listeners) listener(scope);
			}
		};
		return {
			scope,
			async read() {
				await waitForDeviceModelScope();
				return call("read");
			},
			subscribe(onChanged) {
				const listener = (current: string) => {
					if (scope === current) onChanged();
				};
				listeners.add(listener);
				return () => void listeners.delete(listener);
			},
			authorize: (accountId) => change("authorize", accountId ? { accountId } : {}),
			cancel: () => call("cancel"),
			save: (settings) => change("save", { settings }),
			disconnect: (accountId) => change("disconnect", { accountId }),
			test: (accountId, model) => change("test", { accountId, model }),
			models: (accountId) => change("models", { accountId }),
			remove: () => change("delete"),
			openUsage: () => call("open_usage"),
		};
	}, [context]);
}
