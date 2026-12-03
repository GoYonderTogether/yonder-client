import { type ApiClient, ApiError, type Endpoints } from "@yonder/api-client";
import type { DeviceDiagnosticsUpdatePolicy } from "@yonder/protocol";
import type { BotMcpOutcome } from "./desktop-bot-mcp-chat.ts";

export type DiagnosticsTool =
	| { name: "diagnostics_access"; arguments: Record<string, never> }
	| { name: "device_diagnostics"; arguments: { action: "list" } }
	| { name: "device_diagnostics"; arguments: { action: "status" | "logs"; deviceId: string } }
	| {
			name: "device_diagnostics";
			arguments: { action: "update"; deviceId: string; policy?: DeviceDiagnosticsUpdatePolicy };
	  };

export async function hasDeveloperDiagnostics(client: ApiClient, signal: AbortSignal): Promise<boolean> {
	try {
		const access = await client.request<{ enabled: boolean }>("/v1/device-diagnostics/access", { signal });
		return !signal.aborted && access.enabled === true;
	} catch {
		return false;
	}
}

export async function runDiagnosticsTool(
	api: Endpoints,
	client: ApiClient,
	tool: DiagnosticsTool,
	signal: AbortSignal,
): Promise<BotMcpOutcome> {
	const enabled = await hasDeveloperDiagnostics(client, signal);
	if (tool.name === "diagnostics_access") return { result: { enabled } };
	if (!enabled) return { error: "Developer diagnostics are disabled for this account." };
	try {
		const { arguments: input } = tool;
		if (input.action === "list") {
			const { items } = await api.devices();
			signal.throwIfAborted();
			return {
				result: {
					items: items.map(({ id, name, platform, appVersion, status }) => ({
						id,
						name,
						platform,
						appVersion,
						status,
					})),
				},
			};
		}
		return await client.request<{ result: Record<string, unknown> }>(
			`/v1/devices/${encodeURIComponent(input.deviceId)}/diagnostics`,
			{
				body: {
					action: input.action,
					...(input.action === "update" && input.policy ? { policy: input.policy } : {}),
				},
				signal,
			},
		);
	} catch (failure) {
		const reason = failure instanceof ApiError ? failure.details?.reason : undefined;
		switch (reason) {
			case "device_unavailable":
				return { error: "The device is offline or diagnostics are disabled on it." };
			case "device_busy":
				return { error: "The device is handling another diagnostics request." };
			case "device_timeout":
				return { error: "The device did not confirm the diagnostics request in time." };
			default:
				return { error: "The device could not complete the diagnostics request." };
		}
	}
}
