import { type ApiClient, ApiError, type Endpoints } from "@yonder/api-client";
import type { DeviceDiagnosticsUpdatePolicy } from "@yonder/protocol";
import type { BotMcpOutcome } from "./desktop-bot-mcp-chat.ts";

export type DiagnosticsTool =
	| { name: "diagnostics_access"; arguments: Record<string, never> }
	| {
			name: "device_connector_calendar_probe";
			arguments: { deviceId: string; connectionId?: string; from: string; to: string };
	  }
	| { name: "device_diagnostics"; arguments: { action: "list" } }
	| { name: "device_diagnostics"; arguments: { action: "status" | "logs"; deviceId: string } }
	| {
			name: "device_diagnostics";
			arguments: { action: "update"; deviceId: string; policy?: DeviceDiagnosticsUpdatePolicy };
	  };

export async function readDeveloperDiagnosticsAccess(client: ApiClient, signal: AbortSignal): Promise<boolean | null> {
	try {
		const access = await client.request<{ enabled: boolean }>("/v1/device-diagnostics/access", { signal });
		return !signal.aborted && typeof access.enabled === "boolean" ? access.enabled : null;
	} catch {
		return null;
	}
}

export async function hasDeveloperDiagnostics(client: ApiClient, signal: AbortSignal): Promise<boolean> {
	return (await readDeveloperDiagnosticsAccess(client, signal)) === true;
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
		if (tool.name === "device_connector_calendar_probe") {
			const { deviceId, ...body } = tool.arguments;
			const { result } = await client.request<{ result: { count: number; more: boolean } }>(
				`/v1/devices/${encodeURIComponent(deviceId)}/connector-calendar-probe`,
				{ body, signal },
			);
			signal.throwIfAborted();
			return { result: { count: result.count, more: result.more } };
		}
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
			case "calendar_connection_required":
				return { error: "Choose a calendar connection by supplying connectionId." };
			case "calendar_connection_unavailable":
				return { error: "The selected device does not have that calendar connection." };
			case "calendar_date_range_invalid":
				return { error: "Use inclusive YYYY-MM-DD dates with a range of at most 31 days." };
			default:
				if (tool.name === "device_connector_calendar_probe")
					return { error: "The calendar probe failed. Check the device, calendar connection and date range." };
				return { error: "The device could not complete the diagnostics request." };
		}
	}
}
