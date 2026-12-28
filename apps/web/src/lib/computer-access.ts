import type { ConnectorCapabilities } from "@yonder/protocol";
import type { LocalFilesContext } from "./local-files-context.ts";

// A switch can be turned off before the shared grant's PATCH has returned. These
// short-lived holds only deny dispatch; releasing one never authorizes a tool.
type Hold = { context: LocalFilesContext; capability: keyof ConnectorCapabilities };
const pending = new Set<Hold>();

export function sameSession(a: LocalFilesContext, b: LocalFilesContext) {
	return a.ownerId === b.ownerId && a.deviceId === b.deviceId && a.sessionId === b.sessionId;
}

export function suspendComputerAccess(context: LocalFilesContext, capability: keyof ConnectorCapabilities) {
	const hold = { context, capability };
	pending.add(hold);
	return () => {
		pending.delete(hold);
	};
}

export function isComputerAccessSuspended(context: LocalFilesContext, capability: keyof ConnectorCapabilities) {
	for (const hold of pending) {
		if (hold.capability === capability && sameSession(context, hold.context)) return true;
	}
	return false;
}
