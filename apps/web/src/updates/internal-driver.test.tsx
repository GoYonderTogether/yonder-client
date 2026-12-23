// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { renderHook } from "@testing-library/react";
import { useUpdateChannel } from "@yonder/ui-data";
import { afterEach, expect, test, vi } from "vitest";
import { updateDriver, updatePlatform, updaterPlatform } from "./drivers.ts";
import { UpdateOfferProvider, UpdateProvider, useUpdater } from "./provider.tsx";
import { createUpdater } from "./state.ts";
import { useUpdateOffer } from "./update-offer.ts";

vi.mock("../lib/config.ts", () => ({
	BUILD_VERSION: "0.3.26122301",
	internalBuild: () => import.meta.env.VITE_YONDER_ENVIRONMENT === "internal",
	NATIVE_BUILD_CHANNEL: "stable",
}));
vi.mock("@tauri-apps/api/core", () => ({
	invoke: vi.fn(),
	Channel: class {
		constructor(public onmessage: (event: unknown) => void) {}
	},
}));
vi.mock("../lib/meeting-recorder.ts", () => ({ invokeMeetingRecorder: vi.fn(async () => {}) }));
vi.mock("@yonder/ui-data", () => ({ useUpdateChannel: vi.fn(() => ({ state: {} })) }));
vi.mock("./update-offer.ts", () => ({ useUpdateOffer: vi.fn(() => ({})) }));

const currentVersion = "0.3.26122301";
const version = "0.3.26122302";
const metadata = { version, currentVersion, rid: 12, rawJson: { source: "never forward" } };
const sha256 = "a".repeat(64);
const release = { version, sha256, size: 100, versionCode: 26122302 };
function shell(marker: string, userAgent: string) {
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "internal");
	vi.stubEnv("VITE_YONDER_INTERNAL_UPDATES", marker);
	vi.stubGlobal("navigator", { userAgent, maxTouchPoints: 0 });
	Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {} });
}
afterEach(() => {
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.resetAllMocks();
});

test("only a shared internal shell mounts the manual updater without beta enrollment", () => {
	shell("android", "Android");
	const view = renderHook(useUpdater, {
		wrapper: ({ children }) => (
			<UpdateOfferProvider devicePlatform="android" owner="test">
				<UpdateProvider owner="test">{children}</UpdateProvider>
			</UpdateOfferProvider>
		),
	});
	expect(view.result.current?.platform).toBe("android");
	expect(useUpdateChannel).toHaveBeenCalledWith(undefined, false);
	expect(useUpdateOffer).toHaveBeenCalledWith(undefined, "android", "stable");
	expect(invoke).not.toHaveBeenCalled();
	view.unmount();
});

test("temporary, browser, iOS and mismatched internal builds never read online offers or native manifests", async () => {
	const offer = vi.fn();
	for (const [marker, ua] of [
		["", "Android"],
		["android", "Windows"],
		["desktop", "Android"],
		["desktop", "iPhone Mac OS X"],
	] as const) {
		shell(marker, ua);
		expect(updaterPlatform()).toBeNull();
		expect(updatePlatform()).toBeNull();
		for (const platform of ["desktop", "android"] as const)
			expect(await updateDriver(platform, offer).check()).toBeNull();
	}
	shell("desktop", "Windows");
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
	expect(await updateDriver("desktop", offer).check()).toBeNull();
	expect(offer).not.toHaveBeenCalled();
	expect(invoke).not.toHaveBeenCalled();
});
test("desktop stages an opaque native resource and only installs on request", async () => {
	shell("desktop", "Macintosh");
	expect(updatePlatform()).toBeNull();
	expect(updaterPlatform()).toBe("desktop");
	const offer = vi.fn();
	vi.mocked(invoke).mockResolvedValueOnce(metadata).mockResolvedValueOnce(metadata).mockResolvedValueOnce(null);
	const updater = createUpdater(updateDriver("desktop", offer));
	await updater.check();
	expect(updater.getSnapshot()).toMatchObject({ status: "ready", version });
	expect(invoke).toHaveBeenCalledTimes(2);
	expect(await updater.install(version)).toBe(true);
	expect(vi.mocked(invoke).mock.calls).toEqual([
		["restore_channel_update", { manifest: null, expectedVersion: "", returningToStable: false }],
		[
			"restore_channel_update",
			{ manifest: { internalDownload: 12 }, expectedVersion: version, returningToStable: false },
		],
		[
			"restore_channel_update",
			{ manifest: { internalInstall: 12 }, expectedVersion: version, returningToStable: false },
		],
	]);
	expect(offer).not.toHaveBeenCalled();
});
test("desktop discards equal and older handles and refuses a swapped download", async () => {
	shell("desktop", "Windows");
	const driver = updateDriver("desktop");
	for (const version of [currentVersion, "0.3.26122201"]) {
		vi.mocked(invoke)
			.mockResolvedValueOnce({ ...metadata, version })
			.mockResolvedValueOnce(null);
		expect(await driver.check()).toBeNull();
		expect(invoke).toHaveBeenLastCalledWith("restore_channel_update", {
			manifest: { internalClose: 12 },
			expectedVersion: version,
			returningToStable: false,
		});
	}
	vi.mocked(invoke)
		.mockResolvedValueOnce(metadata)
		.mockResolvedValueOnce({ ...metadata, rid: 15 });
	const candidate = await driver.check();
	await expect(candidate?.download(() => {})).rejects.toThrow();
	await expect(candidate?.install?.()).rejects.toThrow();
	await candidate?.close?.();
	await candidate?.close?.();
	expect(invoke).toHaveBeenCalledTimes(7);
});
test("Android receives only the digest and a progress channel; push enrollment stays off", async () => {
	shell("android", "Android");
	expect(updatePlatform()).toBeNull();
	expect(updaterPlatform()).toBe("android");
	const offer = vi.fn();
	vi.mocked(invoke).mockResolvedValueOnce({ versionCode: 26122301 }).mockResolvedValueOnce(release);
	const candidate = await updateDriver("android", offer).check();
	const progress = vi.fn();
	vi.mocked(invoke).mockImplementationOnce(async (_command, args) => {
		const channel = (args as { onProgress: { onmessage: (event: unknown) => void } }).onProgress;
		channel.onmessage({ downloaded: 25, total: 100 });
		channel.onmessage({ downloaded: 200, total: 100 });
		return undefined as never;
	});
	await candidate?.download(progress);
	expect(progress).toHaveBeenCalledExactlyOnceWith(25, 100);
	await expect(candidate?.install?.(() => false)).rejects.toThrow();
	await candidate?.install?.();
	expect(vi.mocked(invoke).mock.calls).toEqual([
		["plugin:android-update|versionCode"],
		["plugin:android-update|latest"],
		["plugin:android-update|download", { sha256, onProgress: expect.anything() }],
		["plugin:android-update|install", { sha256 }],
	]);
	expect(offer).not.toHaveBeenCalled();
});
test("Android requires both higher versions and a coherent digest and version code", async () => {
	shell("android", "Android");
	const driver = updateDriver("android");
	for (const response of [null, { ...release, version: currentVersion }, { ...release, versionCode: 26122301 }]) {
		vi.mocked(invoke).mockResolvedValueOnce({ versionCode: 26122301 }).mockResolvedValueOnce(response);
		expect(await driver.check()).toBeNull();
	}
	for (const response of [
		{ ...release, versionCode: 26122303 },
		{ ...release, sha256: "invalid" },
		{ ...release, size: -1 },
	]) {
		vi.mocked(invoke).mockResolvedValueOnce({ versionCode: 26122301 }).mockResolvedValueOnce(response);
		await expect(driver.check()).rejects.toThrow();
	}
});
