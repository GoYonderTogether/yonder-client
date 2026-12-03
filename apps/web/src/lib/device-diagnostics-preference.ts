import type { Storage } from "@yonder/ui-data";
import { isContactWindow } from "./contact-window.ts";
import { isTauri } from "./keychain.ts";

export const DIAGNOSTICS_PREFERENCE_CHANGED = "yonder:device-diagnostics-preference-changed";

export function supportsDeviceDiagnostics(): boolean {
	return isTauri() && !isContactWindow();
}

function diagnosticsKey(storage: Storage, personId: string): string | null {
	const installationId = storage.get("installation-id");
	return installationId ? `developer-diagnostics:${installationId}:${personId}` : null;
}

export function deviceDiagnosticsEnabled(storage: Storage, personId: string): boolean {
	const key = diagnosticsKey(storage, personId);
	return key !== null && storage.get(key) === "1";
}

export function setDeviceDiagnosticsEnabled(storage: Storage, personId: string, enabled: boolean): boolean {
	const key = diagnosticsKey(storage, personId);
	if (key === null) return false;
	if (enabled) storage.set(key, "1");
	else storage.remove(key);
	window.dispatchEvent(new Event(DIAGNOSTICS_PREFERENCE_CHANGED));
	return deviceDiagnosticsEnabled(storage, personId);
}
