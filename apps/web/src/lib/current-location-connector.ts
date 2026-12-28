import type { Endpoints, LocationPolicy } from "@yonder/api-client";
import { androidStatuses, prepareAndroidConnector, restoreAndroidLocation } from "./android-resources.ts";
import { appleResourceStatuses } from "./apple-resources.ts";
import { isForeground } from "./foreground.ts";
import type { LocalFilesContext } from "./local-files-context.ts";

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

async function permission(platform: "ios" | "android") {
	return platform === "ios"
		? (await appleResourceStatuses())["apple-location"]
		: (await androidStatuses())["android-location"];
}

/** Only a verified receipt for a fresh send can reach here. A policy refresh never prompts. */
export async function requestLocationForSend(
	api: Pick<Endpoints, "deviceLocationPolicy">,
	context: LocalFilesContext,
	platform: "ios" | "android",
	active: () => boolean,
) {
	if (!active()) return false;
	const policy = await api.deviceLocationPolicy(context.deviceId, AbortSignal.timeout(5000));
	if (
		!active() ||
		!(
			unbound(policy) ||
			(policy.current === true &&
				!!policy.connectionId &&
				typeof policy.connectionRevision === "number" &&
				policy.connectionRevision > 0)
		)
	)
		return false;
	const status = await permission(platform);
	if (!active()) return false;
	if (status !== "undetermined") return status === "granted" || (platform === "ios" && status === "limited");
	if (platform === "android") await prepareAndroidConnector(context, "android-location");
	else {
		const { invoke } = await import("@tauri-apps/api/core");
		if (!active()) return false;
		await invoke("plugin:yonder-notifications|prepare_location");
	}
	return true;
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
		const { current, connectionId: id, connectionRevision: revision } = policy;
		if (
			!active() ||
			current !== true ||
			typeof id !== "string" ||
			!id ||
			typeof revision !== "number" ||
			!Number.isSafeInteger(revision) ||
			revision < 1
		)
			return;
		const key = `${id}:${revision}`;
		if (observed === key) return;
		if (platform === "android") await restoreAndroidLocation(context, { id, revision });
		if (!active()) return;
		observed = key;
		changed();
	};
}
