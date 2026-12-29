import type { DeviceInfo } from "@yonder/protocol";
import { useApi } from "@yonder/ui-data";
import { useEffect, useState } from "react";
import { isTauri } from "./keychain.ts";
import { isDesktopExperience } from "./platform.ts";

/** Separate target discovery from the business action. No QR fallback inside a mobile shell. */
export function useWechatMobile(linking: boolean) {
	const api = useApi();
	const [linked, setLinked] = useState<boolean>();
	useEffect(() => {
		if (!isTauri() || isDesktopExperience()) return;
		const controller = new AbortController();
		const signal = controller.signal;
		void (async () => {
			const { invoke } = await import("@tauri-apps/api/core");
			const id = await invoke<string | null>("plugin:yonder-wechat|auth_app_id");
			if (!id || signal.aborted) return;
			const config = await api.wechatMobileConfig(linking, signal);
			if (!signal.aborted && config.appId === id) setLinked(config.linked);
		})().catch(() => {
			/* Older or unconfigured shells keep the existing sign-in methods. */
		});
		return () => controller.abort();
	}, [api, linking]);

	async function authorize(signal: AbortSignal, device?: DeviceInfo) {
		const { invoke } = await import("@tauri-apps/api/core");
		signal.throwIfAborted();
		const { state, ticket } = await api.startWechatMobile(linking, signal);
		signal.throwIfAborted();
		const code = await invoke<string>("plugin:yonder-wechat|authorize", { state });
		signal.throwIfAborted();
		const result = await api.finishWechatMobile(
			{ state, ticket, code, ...(device ? { device } : {}) },
			linking,
			signal,
		);
		if (!signal.aborted && result.status === "linked" && linking) setLinked(true);
		return result;
	}
	return { enabled: linked !== undefined, linked, authorize };
}
