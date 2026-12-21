import type { Updater } from "./state.ts";
import { trustedAppStoreUrl, trustedTestFlightUrl, type UpdateOffer } from "./update-offer.ts";

export type DeviceUpdatePolicy = "wait" | "interrupt";
export type DeviceUpdateState =
	| "checking"
	| "waiting"
	| "up_to_date"
	| "restarting"
	| "installer_opened"
	| "android_permission_required"
	| "app_store_user_action_required"
	| "no_app_store_offer"
	| "testflight_opened"
	| "no_testflight_offer"
	| "failed"
	| "cancelled";

export type RestartItem = {
	id: string;
	title: string;
	kind: "recording" | "task" | "background";
	botName?: string;
	recovery: "resume" | "wait";
};

interface UpdateRequest {
	updater: Updater | null;
	readOffer?: (() => Promise<UpdateOffer | null>) | undefined;
	appleChannel?: "stable" | "beta";
	openAppleUpdate: (url: string) => Promise<void>;
	isCurrent: () => boolean;
	canInstall: () => boolean;
	waitForIdle: () => Promise<boolean>;
	onState: (state: DeviceUpdateState) => void;
}

export async function executeDeviceUpdate(input: UpdateRequest): Promise<DeviceUpdateState> {
	const { updater, isCurrent, canInstall, waitForIdle, onState } = input;
	if (!isCurrent()) return "cancelled";
	onState("checking");
	if (!updater) {
		const stable = input.appleChannel === "stable";
		const missing = stable ? "no_app_store_offer" : "no_testflight_offer";
		const offer = await input.readOffer?.();
		const url =
			offer?.platform === "ios" && offer.channel === (stable ? "stable" : "testflight-internal")
				? (stable ? trustedAppStoreUrl : trustedTestFlightUrl)(offer.url)
				: undefined;
		if (!offer || !url) return missing;
		if (!(await waitForIdle()) || !canInstall()) return "cancelled";
		const current = await input.readOffer?.();
		if (current?.id !== offer.id || current.url !== url || current.version !== offer.version) return missing;
		if (!canInstall()) return "cancelled";
		await input.openAppleUpdate(url);
		return stable ? "app_store_user_action_required" : "testflight_opened";
	}

	await updater.check();
	await updater.waitForCheck();
	if (!isCurrent()) return "cancelled";
	const checked = updater.getSnapshot();
	if (checked.status === "upToDate") return "up_to_date";
	if (!checked.version || !(await updater.prepare(checked.version))) return "failed";
	if (!(await waitForIdle()) || !canInstall()) return "cancelled";
	if (updater.platform === "desktop") onState("restarting");
	if (!(await updater.install(checked.version, canInstall))) {
		if (updater.getSnapshot().installIssue === "permission") return "android_permission_required";
		return canInstall() ? "failed" : "cancelled";
	}
	return updater.platform === "android" ? "installer_opened" : "restarting";
}
