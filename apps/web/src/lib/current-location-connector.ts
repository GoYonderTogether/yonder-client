import type { Endpoints, LocationPolicy } from "@yonder/api-client";
import { androidStatuses, prepareAndroidConnector, restoreAndroidLocation } from "./android-resources.ts";
import { appleResourceStatuses } from "./apple-resources.ts";
import { isForeground } from "./foreground.ts";
import type { LocalFilesContext } from "./local-files-context.ts";

type LocationPlatform = "ios" | "macos" | "android";

function unbound(policy: LocationPolicy) {
	return (
		policy.current === false &&
		policy.canAutoConnect === true &&
		policy.connectionId === null &&
		policy.connectionRevision === null &&
		Number.isSafeInteger(policy.revision) &&
		policy.revision >= 0
	);
}

function bound(
	policy: LocationPolicy,
): policy is LocationPolicy & { connectionId: string; connectionRevision: number } {
	return (
		policy.current === true &&
		typeof policy.connectionId === "string" &&
		policy.connectionId.length > 0 &&
		typeof policy.connectionRevision === "number" &&
		Number.isSafeInteger(policy.connectionRevision) &&
		policy.connectionRevision > 0
	);
}

async function permission(platform: LocationPlatform) {
	return platform === "android"
		? (await androidStatuses())["android-location"]
		: (await appleResourceStatuses())["apple-location"];
}

/** Only a verified receipt for a fresh send can reach here. A policy refresh never prompts. */
export async function requestLocationForSend(
	api: Pick<Endpoints, "deviceLocationPolicy" | "connectCurrentLocation">,
	context: LocalFilesContext,
	platform: LocationPlatform,
	active: () => boolean,
	afterMacPrompt: () => Promise<boolean>,
) {
	if (!active()) return false;
	const policy = await api.deviceLocationPolicy(context.deviceId, AbortSignal.timeout(5000));
	if (!active() || !(unbound(policy) || bound(policy))) return false;
	let status = await permission(platform);
	if (!active()) return false;
	if (status === "undetermined") {
		if (platform === "android") {
			await prepareAndroidConnector(context, "android-location");
			return true;
		}
		const { invoke } = await import("@tauri-apps/api/core");
		if (!active()) return false;
		await invoke("plugin:yonder-notifications|prepare_location");
		if (platform === "ios") return true;
		if (!(await afterMacPrompt())) return false;
		status = await permission(platform);
	}
	if (!active() || !(status === "granted" || (platform !== "android" && status === "limited"))) return false;
	// The Mac server accepts a new binding only during the originating send's grant window.
	if (platform !== "macos" || policy.current) return true;
	const binding = await api.connectCurrentLocation(context.deviceId, policy.revision, AbortSignal.timeout(5000));
	return active() && bound(binding);
}

// Bind the device's existing OS permission only. This must not use prepare() or
// request_permission(), even if the OS permission changes during the request.
export function currentLocationConnector(
	api: Pick<Endpoints, "connectCurrentLocation">,
	context: LocalFilesContext,
	platform: "ios" | "android",
	changed: () => void,
) {
	let observed: string | undefined;
	return async (policy: LocationPolicy, live: () => boolean) => {
		const active = () => live() && isForeground();
		if (!active()) return;
		if (policy.current === false) {
			observed = undefined;
			if (!unbound(policy)) return;
			const status = await permission(platform);
			if (!active() || (status !== "granted" && !(platform === "ios" && status === "limited"))) return;
			policy = await api.connectCurrentLocation(context.deviceId, policy.revision, AbortSignal.timeout(5000));
		}
		if (!active() || !bound(policy)) return;
		const { connectionId: id, connectionRevision: revision } = policy;
		const key = `${id}:${revision}`;
		if (observed === key) return;
		if (platform === "android") await restoreAndroidLocation(context, { id, revision });
		if (!active()) return;
		observed = key;
		changed();
	};
}
