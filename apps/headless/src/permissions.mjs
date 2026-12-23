export function loginCapabilities(flags) {
	const fileTools = flags["file-tools"] === true;
	const terminal = flags.terminal === true;
	return fileTools || terminal ? { fileTools, terminal, desktop: false, browser: false } : null;
}

const modifications = new Set(["create", "edit", "delete", "restore"]);

// An old config has no local mask. Only its exact, still registered grant can supply one.
export function activeGrant(config, items) {
	if (!config.deviceId || !config.connectionId || !Array.isArray(items)) return undefined;
	return items.find(
		(grant) =>
			grant.id === config.connectionId &&
			grant.deviceId === config.deviceId &&
			grant.currentDevice === true &&
			grant.scope === "device" &&
			grant.connectorId === "computer-control" &&
			grant.revision === (config.revision ?? 1) &&
			["fileTools", "terminal"].some(
				(key) =>
					grant.capabilities?.[key] === true &&
					(key !== "fileTools" || deviceRead(config.deviceId, items)) &&
					(config.capabilities === undefined || config.capabilities?.[key] === true),
			),
	);
}

export function allowedCommand(config, command, items) {
	const grant = activeGrant(config, items);
	if (
		!grant ||
		command.connectionId !== grant.id ||
		command.deviceId !== grant.deviceId ||
		command.revision !== grant.revision ||
		command.scope !== grant.scope ||
		command.connectorId !== grant.connectorId ||
		!(Date.parse(command.expiresAt) > Date.now())
	)
		return false;
	const key =
		command.operation === "shell" || command.operation === "shell_job"
			? "terminal"
			: modifications.has(command.operation)
				? "fileTools"
				: null;
	return (
		!!key &&
		(key !== "fileTools" || deviceRead(config.deviceId, items)) &&
		grant.capabilities[key] === true &&
		command.capabilities?.[key] === true &&
		(config.capabilities === undefined || config.capabilities?.[key] === true)
	);
}

export function deviceRead(deviceId, items) {
	return (
		Array.isArray(items) &&
		items.some(
			(item) =>
				item.deviceId === deviceId &&
				item.currentDevice === true &&
				item.scope === "device" &&
				item.connectorId === "local-files",
		)
	);
}
