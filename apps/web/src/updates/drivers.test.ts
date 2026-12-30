import { NetworkError } from "@yonder/api-client";
import { expect, test, vi } from "vitest";
import { updateDriver } from "./drivers.ts";
import { createUpdater } from "./state.ts";

vi.mock("@tauri-apps/api/core", () => ({
	invoke: vi.fn(),
	Channel: class {
		constructor(public onmessage: (value: unknown) => void) {}
	},
}));
vi.mock("@tauri-apps/plugin-updater", () => ({
	check: vi.fn(),
	Update: class {
		constructor(metadata: object) {
			Object.assign(this, metadata);
		}
	},
}));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn(async () => {}) }));
vi.mock("../lib/meeting-recorder.ts", () => ({ invokeMeetingRecorder: vi.fn() }));

test("Android uses the installed versionCode and passes the verified manifest to its native downloader", async () => {
	const { invoke } = await import("@tauri-apps/api/core");
	const release = {
		version: "0.3.26111502",
		versionCode: 26111502,
		url: "https://dl.zethai.cn/android/yonder.apk",
		sha256: "a".repeat(64),
		minSupportedVersion: "0.3.26111401",
	};
	vi.mocked(invoke).mockImplementation(async (command) => {
		if (command === "plugin:android-update|versionCode") return { versionCode: 26111501 } as never;
		if (command === "plugin:android-update|latest") return release as never;
		return undefined as never;
	});
	const candidate = await updateDriver("android").check();
	expect(candidate).toMatchObject({ version: release.version, required: true });
	await candidate?.download(() => {});
	expect(invoke).toHaveBeenCalledWith(
		"plugin:android-update|download",
		expect.objectContaining({ url: release.url, sha256: release.sha256 }),
	);
	vi.mocked(invoke).mockImplementation(async (command) =>
		command === "plugin:android-update|versionCode" ? ({ versionCode: 26111502 } as never) : (release as never),
	);
	expect(await updateDriver("android").check()).toBeNull();
	expect(invoke).not.toHaveBeenCalledWith("plugin:android-update|install", expect.anything());
	await candidate?.install?.();
	expect(invoke).toHaveBeenCalledWith("plugin:android-update|install", { sha256: release.sha256 });
});

test("desktop uses Tauri download then user-initiated install and relaunch", async () => {
	const { check } = await import("@tauri-apps/plugin-updater");
	const { relaunch } = await import("@tauri-apps/plugin-process");
	const { invokeMeetingRecorder } = await import("../lib/meeting-recorder.ts");
	vi.mocked(invokeMeetingRecorder).mockResolvedValue(undefined);
	const update = {
		version: "0.3.12",
		download: vi.fn(async () => {}),
		install: vi.fn(async () => {}),
		close: vi.fn(async () => {}),
	};
	vi.mocked(check).mockResolvedValue(update as never);
	const updater = createUpdater(updateDriver("desktop"));
	await updater.check();
	expect(update.download).toHaveBeenCalledOnce();
	expect(update.install).not.toHaveBeenCalled();
	vi.mocked(invokeMeetingRecorder).mockRejectedValueOnce(new Error("local storage failed"));
	expect(await updater.install()).toBe(false);
	expect(updater.getSnapshot().installIssue).toBe("recording");
	expect(update.install).not.toHaveBeenCalled();
	update.install.mockRejectedValueOnce(new Error("installer failed"));
	expect(await updater.install()).toBe(false);
	expect(updater.getSnapshot().error).toBe("install");
	expect(updater.getSnapshot().installIssue).toBeUndefined();
	expect(JSON.stringify(updater.getSnapshot())).not.toContain("installer failed");
	expect(invokeMeetingRecorder).toHaveBeenCalledWith("interrupt_for_restart", { restore: true });
	expect(await updater.install()).toBe(true);
	expect(update.install).toHaveBeenCalledTimes(2);
	expect(relaunch).toHaveBeenCalledOnce();
});

test.each(["stable", "beta"] as const)(
	"Android uses the authorized %s manifest and rechecks before handing off its staged installer",
	async (channel) => {
		const { invoke } = await import("@tauri-apps/api/core");
		vi.mocked(invoke).mockClear();
		vi.mocked(invoke).mockImplementation(async (command) =>
			command === "plugin:android-update|versionCode" ? ({ versionCode: 26111501 } as never) : (undefined as never),
		);
		const manifest = {
			version: "0.3.26111502",
			versionCode: 26111502,
			url: "https://dl.zethai.cn/android/yonder-0.3.26111502.apk",
			sha256: "b".repeat(64),
		};
		const offer = { id: channel, channel, platform: "android", version: manifest.version, manifest } as const;
		const read = vi.fn().mockResolvedValueOnce(offer);
		const candidate = await updateDriver("android", read).check();
		expect(candidate).toBeTruthy();
		await candidate?.download(() => {});
		expect(invoke).not.toHaveBeenCalledWith("plugin:android-update|latest");
		for (const change of [
			null,
			{ sha256: "a".repeat(64) },
			{ versionCode: manifest.versionCode + 1 },
			{ url: `${manifest.url}2` },
		]) {
			read.mockResolvedValueOnce(change && { ...offer, manifest: { ...manifest, ...change } });
			await expect(candidate?.install?.()).rejects.toMatchObject({ stage: "offer" });
		}
		expect(read).toHaveBeenCalledTimes(5);
		expect(invoke).not.toHaveBeenCalledWith("plugin:android-update|install", expect.anything());
	},
);

test("a stalled offer recheck leaves the staged installer available for another attempt", async () => {
	const { invoke } = await import("@tauri-apps/api/core");
	vi.mocked(invoke)
		.mockClear()
		.mockImplementation(async (command) =>
			command === "plugin:android-update|versionCode" ? ({ versionCode: 26111501 } as never) : (undefined as never),
		);
	const manifest = {
		version: "0.3.26111502",
		versionCode: 26111502,
		url: "https://dl.zethai.cn/android/yonder-0.3.26111502.apk",
		sha256: "b".repeat(64),
	};
	const offer = { id: "beta", channel: "beta", platform: "android", version: manifest.version, manifest } as const;
	const readOffer = vi.fn<(signal?: AbortSignal) => Promise<typeof offer>>().mockResolvedValue(offer);
	const updater = createUpdater(updateDriver("android", readOffer));
	expect(await updater.prepare(offer.version)).toBe(true);
	readOffer.mockImplementationOnce(() => new Promise(() => {}));
	vi.useFakeTimers();
	try {
		const installing = updater.install();
		await vi.advanceTimersByTimeAsync(12_000);
		expect(await installing).toBe(false);
		expect(readOffer.mock.calls[1]?.[0]?.aborted).toBe(true);
		expect(updater.getSnapshot()).toMatchObject({ status: "error", error: "install", version: offer.version });
		expect(invoke).not.toHaveBeenCalledWith("plugin:android-update|install", expect.anything());
		expect(await updater.install()).toBe(true);
		expect(invoke).toHaveBeenCalledWith("plugin:android-update|install", { sha256: manifest.sha256 });
	} finally {
		vi.useRealTimers();
	}
});

test("desktop promotion reuses only the authorized signed package, even when the release ID changes", async () => {
	const { invoke } = await import("@tauri-apps/api/core");
	const { invokeMeetingRecorder } = await import("../lib/meeting-recorder.ts");
	vi.mocked(invokeMeetingRecorder).mockClear().mockResolvedValue(undefined);
	const version = "1.0.2";
	const url = "https://dl.zethai.cn/desktop/1.0.2/Yonder.app.tar.gz";
	const manifest = (signature: string, path = url) => ({
		version,
		platforms: { "darwin-aarch64": { url: path, signature } },
	});
	const beta = { id: "one", version, platform: "macos", channel: "beta", manifest: manifest("signed") };
	const read = vi.fn().mockResolvedValueOnce(beta);
	const update = { version, download: vi.fn(), install: vi.fn() };
	vi.mocked(invoke).mockResolvedValueOnce(update);
	const updater = createUpdater(updateDriver("desktop", read));
	await updater.prepare(version);
	for (const change of [
		null,
		{ ...beta, version: "1.0.3" },
		{ ...beta, platform: "windows" },
		{ ...beta, manifest: manifest("") },
		{ ...beta, manifest: manifest("other") },
		{ ...beta, manifest: manifest("signed", `${url}2`) },
	]) {
		read.mockResolvedValueOnce(change);
		expect(await updater.install(version)).toBe(false);
		expect(updater.getSnapshot().installIssue).toBe("offer");
	}
	expect(invokeMeetingRecorder).not.toHaveBeenCalled();
	expect(update.install).not.toHaveBeenCalled();
	read
		.mockRejectedValueOnce(new NetworkError("offline"))
		.mockResolvedValueOnce({ ...beta, id: "two", channel: "stable" });
	const { relaunch } = await import("@tauri-apps/plugin-process");
	vi.mocked(relaunch)
		.mockClear()
		.mockRejectedValueOnce("failure")
		.mockRejectedValueOnce("failure")
		.mockResolvedValue(undefined);
	expect(await updater.install(version)).toBe(false);
	expect(updater.getSnapshot().installIssue).toBe("restart");
	expect(relaunch).toHaveBeenCalledTimes(2);
	await updater.check();
	expect(await updater.install(version)).toBe(true);
	expect(read).toHaveBeenCalledTimes(9);
	expect(update.download).toHaveBeenCalledOnce();
	expect(update.install).toHaveBeenCalledOnce();
});

test("desktop rechecks the active session and draft before relaunching after installation", async () => {
	const { check } = await import("@tauri-apps/plugin-updater");
	const { relaunch } = await import("@tauri-apps/plugin-process");
	const { invokeMeetingRecorder } = await import("../lib/meeting-recorder.ts");
	vi.mocked(relaunch).mockClear();
	vi.mocked(invokeMeetingRecorder).mockResolvedValue(undefined);
	let current = true;
	const install = vi.fn(async () => {
		current = false;
	});
	vi.mocked(check).mockResolvedValue({ version: "0.3.12", download: vi.fn(), install } as never);
	const updater = createUpdater(updateDriver("desktop"));
	await updater.check();
	expect(await updater.install("0.3.12", () => current)).toBe(false);
	expect(relaunch).not.toHaveBeenCalled();
	expect(updater.getSnapshot().installIssue).toBe("restart");
	current = true;
	expect(await updater.install("0.3.12", () => current)).toBe(true);
	expect(install).toHaveBeenCalledOnce();
	expect(relaunch).toHaveBeenCalledOnce();
});

test.each(["stable", "beta", "macos"])(
	"desktop %s releases the Windows browser daemon only at install time",
	async (channel) => {
		const { invoke } = await import("@tauri-apps/api/core");
		const { check } = await import("@tauri-apps/plugin-updater");
		const { invokeMeetingRecorder } = await import("../lib/meeting-recorder.ts");
		vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
		vi.stubGlobal("navigator", { userAgent: channel === "macos" ? "Macintosh" : "Windows NT 10.0" });
		const events: string[] = [];
		const version = "1.0.2";
		const update = {
			version,
			download: vi.fn(),
			install: vi.fn(async () => {
				events.push("install");
			}),
		};
		vi.mocked(check).mockResolvedValue(update as never);
		vi.mocked(invokeMeetingRecorder).mockResolvedValue(undefined);
		vi.mocked(invoke).mockImplementation(async (command) => {
			if (command === "restore_channel_update") return update as never;
			events.push(command);
			return undefined as never;
		});
		const offer = {
			id: "one",
			version,
			platform: "windows",
			channel: "beta",
			manifest: {
				version,
				platforms: { "windows-x86_64": { url: "https://dl.zethai.cn/desktop/1.0.2/Yonder.exe", signature: "signed" } },
			},
		} as const;
		try {
			const candidate = await updateDriver("desktop", channel === "beta" ? async () => offer : undefined).check();
			await candidate?.download(() => {});
			expect(events).toEqual([]);
			await candidate?.install?.();
			expect(events).toEqual(channel === "macos" ? ["install"] : ["prepare_windows_update", "install"]);
		} finally {
			vi.unstubAllGlobals();
		}
	},
);
