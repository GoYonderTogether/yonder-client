import { expect, test, vi } from "vitest";
import { executeDeviceUpdate } from "./device-update.ts";
import { createUpdater } from "./state.ts";

test("Android stages the checked package but never invokes the installer after the request expires", async () => {
	const download = vi.fn(async () => {});
	const install = vi.fn(async () => {});
	const updater = createUpdater({
		platform: "android",
		check: async () => ({ version: "1.2.3", required: false, download, install }),
	});
	let current = true;
	const isCurrent = () => current;
	const waitForIdle = vi.fn(async () => {
		expect(download).toHaveBeenCalledOnce();
		current = false;
		return true;
	});
	expect(
		await executeDeviceUpdate({
			updater,
			isCurrent,
			canInstall: isCurrent,
			waitForIdle,
			openAppleUpdate: vi.fn(),
			onState: vi.fn(),
		}),
	).toBe("cancelled");
	expect(install).not.toHaveBeenCalled();
});

test("iPhone opens only the verified TestFlight offer and reports an external handoff", async () => {
	const openAppleUpdate = vi.fn(async () => {});
	const input = {
		updater: null,
		readOffer: async () => ({
			platform: "ios" as const,
			id: "verified",
			version: "1.2.3",
			channel: "testflight-internal" as const,
			url: "https://testflight.apple.com/join/ABCDef12",
		}),
		isCurrent: () => true,
		canInstall: () => true,
		waitForIdle: async () => true,
		openAppleUpdate,
		onState: vi.fn(),
	};
	await expect(executeDeviceUpdate(input)).resolves.toBe("testflight_opened");
	expect(openAppleUpdate).toHaveBeenCalledWith("https://testflight.apple.com/join/ABCDef12");
	openAppleUpdate.mockClear();
	await expect(
		executeDeviceUpdate({
			...input,
			readOffer: async () => ({ ...(await input.readOffer()), url: "https://example.com" }),
		}),
	).resolves.toBe("no_testflight_offer");
	expect(openAppleUpdate).not.toHaveBeenCalled();
	await expect(
		executeDeviceUpdate({
			...input,
			readOffer: vi
				.fn()
				.mockResolvedValueOnce(await input.readOffer())
				.mockResolvedValueOnce(null),
		}),
	).resolves.toBe("no_testflight_offer");
	expect(openAppleUpdate).not.toHaveBeenCalled();
});

test("stable iPhone hands off only the pinned App Store listing and leaves installation to the user", async () => {
	const openAppleUpdate = vi.fn(async () => {});
	const offer = {
		platform: "ios" as const,
		id: "ios:stable:1.0.0",
		version: "1.0.0",
		channel: "stable" as const,
		url: "https://apps.apple.com/cn/app/id6829804055",
	};
	const input = {
		updater: null,
		appleChannel: "stable" as const,
		readOffer: async () => offer,
		isCurrent: () => true,
		canInstall: () => true,
		waitForIdle: async () => true,
		openAppleUpdate,
		onState: vi.fn(),
	};
	await expect(executeDeviceUpdate(input)).resolves.toBe("app_store_user_action_required");
	expect(openAppleUpdate).toHaveBeenCalledExactlyOnceWith(offer.url);
	openAppleUpdate.mockClear();
	await expect(executeDeviceUpdate({ ...input, readOffer: async () => null })).resolves.toBe("no_app_store_offer");
	await expect(
		executeDeviceUpdate({
			...input,
			readOffer: async () => ({ ...offer, url: offer.url.replace("6829804055", "469337564") }),
		}),
	).resolves.toBe("no_app_store_offer");
	expect(openAppleUpdate).not.toHaveBeenCalled();
});
