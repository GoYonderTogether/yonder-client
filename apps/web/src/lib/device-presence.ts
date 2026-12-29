import type { useDevices } from "@yonder/ui-data";

/** A cached device may still supply its name after a failed refresh. Neither
 * online state nor verified same-host routing can be inferred from it. */
export function hasLiveDeviceSnapshot(query: ReturnType<typeof useDevices>) {
	return !query.isPending && !query.isError && !query.isPaused && !!query.data && !query.data.snapshotUnavailable;
}
