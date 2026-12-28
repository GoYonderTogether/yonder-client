import type { ConnectorCommand, ConnectorInstance } from "@yonder/protocol";

function supported(command: ConnectorCommand) {
	if (command.operation === "browser_status") return true;
	if (!command.origin?.taskId?.startsWith("run_")) return false;
	if (command.operation === "browser_session") {
		const { action, provider } = command.args ?? {};
		return (
			action === "stop" ||
			action === "list" ||
			(action === "start" && (provider === "browserskill_chrome" || provider === "browserskill_edge"))
		);
	}
	return command.operation === "browser_navigate" || command.operation === "browser_observe";
}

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
		supported(command) &&
		grant?.connectorId === command.connectorId &&
		grant.scope === command.scope &&
		grant.revision === command.revision &&
		grant.capabilities.browser === true
	);
}
