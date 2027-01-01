export function loginCapabilities(flags) {
	const fileTools = flags["file-tools"] === true;
	const terminal = flags.terminal === true;
	return fileTools || terminal ? { fileTools, terminal, desktop: false, browser: false } : null;
}

const reads = new Set(["list", "read", "grep", "index", "search"]);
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
					(key !== "fileTools" || !!deviceRead(config.deviceId, items, config.readGrant)) &&
					(config.capabilities === undefined || config.capabilities?.[key] === true),
			),
	);
}

export function allowedCommand(config, command, items) {
	const reader = command.connectorId === "local-files";
	const grant = reader ? activeReader(config, items) : activeGrant(config, items);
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
	const original = command.operation === "asset_original";
	if (reader) return grant.status === "online" && readOnly(command) && (original || reads.has(command.operation));
	if (original && (grant.status !== "online" || activeReader(config, items)?.status !== "online")) return false;
	const key =
		command.operation === "shell" || command.operation === "shell_job"
			? "terminal"
			: original || modifications.has(command.operation)
				? "fileTools"
				: null;
	return (
		!!key &&
		(key !== "fileTools" || !!deviceRead(config.deviceId, items, config.readGrant)) &&
		grant.capabilities[key] === true &&
		command.capabilities?.[key] === true &&
		(config.capabilities === undefined || config.capabilities?.[key] === true)
	);
}

export function deviceRead(deviceId, items, binding) {
	if (!deviceId || !Array.isArray(items)) return;
	return items.find(
		(item) =>
			item.deviceId === deviceId &&
			item.currentDevice === true &&
			item.scope === "device" &&
			item.connectorId === "local-files" &&
			(!binding || (item.id === binding.id && item.revision === binding.revision)),
	);
}

function readOnly({ capabilities: caps }) {
	return caps?.fileTools === false && caps.terminal === false && caps.desktop === false && caps.browser === false;
}

export function validReadGrant(grant) {
	return (
		typeof grant?.id === "string" &&
		grant.id.length > 0 &&
		Number.isSafeInteger(grant.revision) &&
		grant.revision > 0 &&
		readOnly(grant)
	);
}

// Older configs used a whole-device grant only as a prerequisite for writes.
export function activeReader(config, items) {
	if (!config.readGrant || config.capabilities?.fileTools !== true) return;
	const grant = deviceRead(config.deviceId, items, config.readGrant);
	if (validReadGrant(grant)) return grant;
}
