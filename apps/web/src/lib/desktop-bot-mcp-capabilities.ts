import type { Endpoints } from "@yonder/api-client";
import type { DeviceSummary } from "@yonder/protocol";
import { checkSession, failure, type McpOutcome, type McpSession } from "./desktop-bot-mcp-shared.ts";

/** The capability tool of the local Bot MCP: which devices and connectors a task may name. */
export type BotMcpCapabilitiesTool = { name: "list_capabilities"; arguments: Record<string, never> };

type CapabilitiesApi = Pick<Endpoints, "devices" | "connectors">;

/**
 * What the account can actually reach: online devices and the connectors they authorised. Metadata
 * only — a name, a kind, a status — never a file, a calendar entry or a message.
 */
export function createBotMcpCapabilities({ api, personId, signal, isSignedIn }: McpSession & { api: CapabilitiesApi }) {
	const session: McpSession = { api: api as Endpoints, personId, signal, isSignedIn };
	return async (): Promise<McpOutcome> => {
		try {
			checkSession(session);
			const [devices, connectors] = await Promise.all([api.devices(), api.connectors()]);
			checkSession(session);
			return {
				result: {
					devices: devices.items.map((device: DeviceSummary) => ({
						deviceId: device.id,
						name: device.name,
						platform: device.platform,
						online: device.status === "online",
						...(device.topology
							? {
									topology: {
										sameHostWithCurrent: device.topology.sameHostWithCurrent,
										sameHostPeerDeviceIds: device.topology.sameHostPeerDeviceIds,
										lanPeers: device.topology.lanPeers,
									},
								}
							: {}),
					})),
					connectors: connectors.items.map((connector) => ({
						connectionId: connector.id,
						kind: connector.connectorId,
						label: connector.name,
						deviceId: connector.deviceId,
						status: connector.status === "online" ? "ready" : "offline",
					})),
				},
			};
		} catch (error) {
			return failure(session, error, "Yonder could not read the device and connector list.");
		}
	};
}
