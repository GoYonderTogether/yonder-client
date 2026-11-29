import {
	BROWSER_ADDITIONAL_OPERATIONS,
	browserCommandFeature,
	type ConnectorCommand,
	type ConnectorInstance,
} from "@yonder/protocol";

export function browserGrantMatches(
	command: ConnectorCommand,
	grant: Pick<ConnectorInstance, "connectorId" | "scope" | "capabilities" | "revision"> | undefined,
): boolean {
	return (
		command.connectorId === "computer-control" &&
		command.capabilities.browser === true &&
		command.scope === "device" &&
		command.path === "" &&
		Boolean(command.origin?.conversationId && command.origin?.botId) &&
		(!!command.origin?.taskId ||
			(!BROWSER_ADDITIONAL_OPERATIONS.some((operation) => operation === command.operation) &&
				!browserCommandFeature(command.operation, command.args))) &&
		grant?.connectorId === command.connectorId &&
		grant.scope === command.scope &&
		grant.revision === command.revision &&
		grant.capabilities.browser === true
	);
}
