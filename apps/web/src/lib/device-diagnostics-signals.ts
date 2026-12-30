export type DiagnosticSignal =
	| "connector_call_failed"
	| "connector_poll_failed"
	| "realtime_reconnecting"
	| "realtime_recovered"
	| "updater_check_failed"
	| "updater_download_failed"
	| "updater_install_failed"
	| "remote_update_waiting"
	| "remote_update_failed"
	| "remote_update_cancelled"
	| "remote_update_up_to_date"
	| "remote_update_restart"
	| "remote_update_installer_opened"
	| "remote_update_install_permission_required"
	| "remote_update_store_opened"
	| "remote_update_no_offer";

type DiagnosticConnectorCode =
	| "permission_denied"
	| "not_found"
	| "unavailable"
	| "disconnected"
	| "timeout"
	| "desktop_permission_required"
	| "read_failed"
	| "operation_failed";

const connectorCodes: ReadonlySet<string> = new Set<DiagnosticConnectorCode>([
	"permission_denied",
	"not_found",
	"unavailable",
	"disconnected",
	"timeout",
	"desktop_permission_required",
	"read_failed",
	"operation_failed",
]);

export type DiagnosticSignalEvent = { signal: DiagnosticSignal; code?: DiagnosticConnectorCode };
const listeners = new Set<(entry: DiagnosticSignalEvent) => void>();

export function connectorDiagnosticCode(candidate: unknown): DiagnosticConnectorCode | undefined {
	return typeof candidate === "string" && connectorCodes.has(candidate)
		? (candidate as DiagnosticConnectorCode)
		: undefined;
}

export function reportDeviceDiagnostic(signal: DiagnosticSignal, candidate?: unknown): void {
	const code =
		signal === "connector_call_failed" || signal === "connector_poll_failed"
			? connectorDiagnosticCode(candidate)
			: undefined;
	const entry = code ? { signal, code } : { signal };
	for (const listener of listeners) listener(entry);
}

export function subscribeDeviceDiagnostics(listener: (entry: DiagnosticSignalEvent) => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
