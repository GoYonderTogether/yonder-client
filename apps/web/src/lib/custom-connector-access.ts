import {
	type ConnectorRequestView,
	type CustomConnectorManifest,
	type CustomConnectorProposal,
	customRecordScope,
	type LocalConfirmRequestPayload,
} from "@yonder/protocol";

/** Initial sync and full records never qualify for an immediate interruption. */
export function customWakeReasons(manifest: CustomConnectorManifest, allowed: string[]) {
	if (!manifest.poll || !allowed.includes(manifest.poll.tool)) return [];
	const reasons = new Set<string>();
	for (const event of Object.values(manifest.events)) {
		if (event.visibility !== "private" || event.level !== 1 || event.weight !== 3 || event.recordFormat) continue;
		const reason = event.reason.trim();
		if (reason) reasons.add(reason);
	}
	return [...reasons];
}

export function customConfirmation(
	row: ConnectorRequestView,
	proposal: CustomConnectorProposal,
	allowedTools: string[],
	wake: boolean,
) {
	const { manifest } = proposal;
	const connectionId = row.connectionIds[0];
	return {
		...(connectionId ? { connectionId } : {}),
		revision: proposal.revision,
		slug: proposal.slug,
		entrySha256: proposal.entrySha256,
		allowedTools,
		...(manifest.poll ? { pollTool: manifest.poll.tool } : {}),
		...customRecordScope(manifest),
		allowWake: wake && customWakeReasons(manifest, allowedTools).length > 0,
	};
}

/** A displayed choice cannot be carried to a different device, proposed revision or permission set. */
export function currentCustomProposal(
	row: ConnectorRequestView | undefined,
	requestId: string,
	deviceId: string | undefined,
	expected: Pick<
		NonNullable<LocalConfirmRequestPayload["custom"]>,
		"slug" | "revision" | "entrySha256" | "allowedTools" | "connectionId" | "recordEvents" | "pollTool"
	>,
) {
	const proposal = row?.proposal;
	if (
		!proposal ||
		!row ||
		!deviceId ||
		row.id !== requestId ||
		row.state !== "pending" ||
		proposal.deviceId !== deviceId ||
		proposal.slug !== expected.slug ||
		proposal.revision !== expected.revision ||
		proposal.entrySha256 !== expected.entrySha256 ||
		row.connectionIds[0] !== expected.connectionId ||
		proposal.manifest.poll?.tool !== expected.pollTool
	)
		return;
	const records = customRecordScope(proposal.manifest).recordEvents ?? [];
	if (
		records.length !== (expected.recordEvents?.length ?? 0) ||
		records.some((name) => !expected.recordEvents?.includes(name))
	)
		return;
	const names = new Set(proposal.manifest.tools.map((tool) => tool.name));
	if (
		new Set(expected.allowedTools).size !== expected.allowedTools.length ||
		expected.allowedTools.some((name) => !names.has(name))
	)
		return;
	return proposal;
}
