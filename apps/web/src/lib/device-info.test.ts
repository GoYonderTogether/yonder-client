// @vitest-environment jsdom
import { createMemoryStorage } from "@yonder/ui-data";
import { afterEach, expect, test, vi } from "vitest";
import { deviceInfo, loadStableInstallationId, loadSystemDeviceName } from "./device-info.ts";

import { deviceLinksEnabled, setDeviceLinksEnabled } from "./device-links-preference.ts";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

afterEach(() => {
	vi.unstubAllGlobals();
	invoke.mockReset();
});

test("each installation keeps its identity across sign-ins, while two Windows clients stay separate", () => {
	vi.stubGlobal("navigator", { userAgent: "Windows NT 10.0", maxTouchPoints: 0 });
	vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
	const first = createMemoryStorage();
	const second = createMemoryStorage();
	const a = deviceInfo(first, "1");
	const b = deviceInfo(second, "1");
	expect(a.platform).toBe("windows");
	expect(a.installationId).not.toBe(b.installationId);
	expect(deviceInfo(first, "2").installationId).toBe(a.installationId);
});

test.each([
	["Macintosh", 0, "macos"],
	["Macintosh", 5, "ios"],
	["iPhone", 1, "ios"],
	["Android", 1, "android"],
	["Linux", 0, "linux"],
])("only native shells report their actual OS: %s", (userAgent, maxTouchPoints, platform) => {
	vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
	vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
	expect(deviceInfo(createMemoryStorage(), "1").platform).toBe(platform);
	vi.stubGlobal("window", {});
	expect(deviceInfo(createMemoryStorage(), "1").platform).toBe("web");
});

test("the system name updates display metadata without changing the installation or its platform", async () => {
	vi.stubGlobal("navigator", { userAgent: "Macintosh", maxTouchPoints: 0 });
	vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
	const storage = createMemoryStorage();
	const original = deviceInfo(storage, "1");
	invoke.mockResolvedValueOnce("  工作室的 Mac 🖥️  ");
	expect(deviceInfo(storage, "2", await loadSystemDeviceName())).toEqual({
		...original,
		name: "工作室的 Mac 🖥️",
		appVersion: "2",
	});
	expect(invoke).toHaveBeenCalledWith("plugin:yonder-device-info|system_name");
	expect(deviceInfo(storage, "1", "🚀".repeat(65))).toEqual(original);
	invoke.mockRejectedValueOnce(new Error("unavailable in older shells"));
	expect(deviceInfo(storage, "1", await loadSystemDeviceName())).toEqual(original);
});

test("the browser keeps its fallback and does not query the native bridge", async () => {
	vi.stubGlobal("navigator", { userAgent: "Macintosh", maxTouchPoints: 0 });
	vi.stubGlobal("window", {});
	expect(await loadSystemDeviceName()).toBeNull();
	expect(invoke).not.toHaveBeenCalled();
	expect(deviceInfo(createMemoryStorage(), "1", "Should not be used")).toMatchObject({ name: "Mac", platform: "web" });
});

test("native installation id migrates legacy storage, syncs back into storage, and falls back safely", async () => {
	vi.stubGlobal("navigator", { userAgent: "Macintosh", maxTouchPoints: 0 });
	vi.stubGlobal("window", {});
	const browserStorage = createMemoryStorage();
	expect(await loadStableInstallationId(browserStorage)).toBeNull();
	expect(invoke).not.toHaveBeenCalled();

	vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
	const storage = createMemoryStorage();
	storage.set("installation-id", "legacy-id-12345678");
	invoke.mockResolvedValueOnce("native-id-87654321");

	expect(await loadStableInstallationId(storage)).toBe("native-id-87654321");
	expect(invoke).toHaveBeenCalledWith("plugin:yonder-device-info|installation_id", {
		legacyId: "legacy-id-12345678",
	});
	expect(storage.get("installation-id")).toBe("native-id-87654321");
	expect(deviceInfo(storage, "1").installationId).toBe("native-id-87654321");

	invoke.mockRejectedValueOnce(new Error("unavailable in older shells"));
	expect(await loadStableInstallationId(storage)).toBeNull();
	expect(storage.get("installation-id")).toBe("native-id-87654321");

	invoke.mockResolvedValueOnce(null);
	expect(await loadStableInstallationId(storage)).toBeNull();
	expect(storage.get("installation-id")).toBe("native-id-87654321");
});

test("a fresh native installation defaults only LAN discovery on and preserves an explicit off", async () => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	const storage = createMemoryStorage();
	invoke.mockImplementation((_command, { legacyId }) => legacyId);
	await loadStableInstallationId(storage);
	expect(deviceLinksEnabled(storage)).toBe(true);
	expect(deviceLinksEnabled(storage, "host")).toBe(false);
	setDeviceLinksEnabled(storage, false);
	await loadStableInstallationId(storage);
	expect(deviceLinksEnabled(storage)).toBe(false);
	storage.remove("installation-id");
	await loadStableInstallationId(storage);
	expect(deviceLinksEnabled(storage)).toBe(false);
});

test("missing preference after a legacy opt-out or WebView reset is not a new installation", async () => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	const storage = createMemoryStorage();
	storage.set("installation-id", "existing-device-id");
	invoke.mockResolvedValue("existing-device-id");
	await loadStableInstallationId(storage);
	expect(deviceLinksEnabled(storage)).toBe(false);
	storage.clear();
	await loadStableInstallationId(storage);
	expect(deviceLinksEnabled(storage)).toBe(false);
	storage.clear();
	invoke.mockRejectedValueOnce(new Error("native identity unavailable"));
	await loadStableInstallationId(storage);
	expect(deviceLinksEnabled(storage)).toBe(false);
});

test.each([null, "0", "lan", "host", "1"])(
	"LAN and localhost toggles preserve each other for prior preference %s",
	(prior) => {
		for (const mode of ["host", "lan"] as const) {
			const storage = createMemoryStorage();
			if (prior !== null) storage.set("yonder.device-links.opt-in.v2", prior);
			const other = mode === "lan" ? "host" : "lan";
			const keepOther = prior === "1" || prior === other;
			expect(deviceLinksEnabled(storage, other)).toBe(keepOther);
			for (const next of [true, false, true]) {
				expect(setDeviceLinksEnabled(storage, next, mode)).toBe(next);
				expect(deviceLinksEnabled(storage, other)).toBe(keepOther);
			}
		}
	},
);
