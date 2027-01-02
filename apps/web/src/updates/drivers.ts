import { BUILD_VERSION, internalBuild } from "../lib/config.ts";
import { isTauri } from "../lib/keychain.ts";
import { isWindowsDesktopShell } from "../lib/platform.ts";
import { type UpdateCandidate, type UpdateDriver, UpdateInstallError, type UpdatePlatform } from "./state.ts";
import { compareVersions } from "./version.ts";

export function updatePlatform(): UpdatePlatform | null {
	return internalBuild() ? null : shellPlatform();
}

// Keep update push enrollment separate from the isolated, manually invoked updater.
export function updaterPlatform(): UpdatePlatform | null {
	const platform = shellPlatform();
	return internalBuild() && import.meta.env.VITE_YONDER_INTERNAL_UPDATES === platform ? platform : null;
}

function shellPlatform(): UpdatePlatform | null {
	if (!isTauri() || typeof navigator === "undefined") return null;
	const ua = navigator.userAgent;
	if (/Android/i.test(ua)) return "android";
	if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return null;
	return /Macintosh|Mac OS X|Windows/i.test(ua) ? "desktop" : null;
}

export function updateDriver(platform: UpdatePlatform): UpdateDriver {
	return {
		platform,
		async check() {
			if (import.meta.env.VITE_YONDER_ENVIRONMENT === "internal") {
				if (updaterPlatform() !== platform) return null;
				const { checkInternal } = await import("./internal-driver.ts");
				return checkInternal(platform);
			}
			return platform === "desktop" ? checkDesktop() : checkAndroid();
		},
	};
}

async function checkDesktop(): Promise<UpdateCandidate | null> {
	const updater = await import("@tauri-apps/plugin-updater");
	const update = await updater.check();
	if (!update) return null;
	let downloaded = 0;
	let total = 0;
	let installed = false;
	return {
		version: update.version,
		isInstalled: () => installed,
		required: false,
		async download(progress) {
			await update.download((event) => {
				if (event.event === "Started") total = event.data.contentLength ?? 0;
				if (event.event === "Progress") downloaded += event.data.chunkLength;
				progress(downloaded, total);
			});
		},
		async install(isCurrent) {
			// Save the recording so the user can continue it after restarting.
			const { invokeMeetingRecorder } = await import("../lib/meeting-recorder.ts");
			if (isCurrent && !isCurrent()) throw new Error("Update cancelled");
			await invokeMeetingRecorder("interrupt_for_restart", {}).catch(() => {
				throw new UpdateInstallError("recording");
			});
			try {
				if (isCurrent && !isCurrent()) throw new Error("Update cancelled");
				if (!installed) {
					if (isWindowsDesktopShell()) {
						const { invoke } = await import("@tauri-apps/api/core");
						await invoke("prepare_windows_update");
						if (isCurrent && !isCurrent()) throw new Error("Update cancelled");
					}
					await update.install();
					installed = true;
				}
				const { relaunch } = await import("@tauri-apps/plugin-process");
				if (isCurrent && !isCurrent()) throw new UpdateInstallError("restart");
				await relaunch().catch((error) => {
					if (isCurrent && !isCurrent()) throw error;
					return relaunch();
				});
			} catch (error) {
				await invokeMeetingRecorder("interrupt_for_restart", { restore: true }).catch(() => undefined);
				if (installed) throw new UpdateInstallError("restart");
				throw error;
			}
		},
		close: () => update.close(),
	};
}

interface AndroidManifest {
	version: string;
	versionCode: number;
	url: string;
	sha256: string;
	minSupportedVersion?: string;
}

export function parseAndroidManifest(value: unknown): AndroidManifest {
	if (!value || typeof value !== "object") throw new Error("Invalid release");
	const data = value as Record<string, unknown>;
	if (
		typeof data.version !== "string" ||
		!Number.isSafeInteger(data.versionCode) ||
		(data.versionCode as number) < 1 ||
		typeof data.url !== "string" ||
		typeof data.sha256 !== "string" ||
		!/^[a-f\d]{64}$/i.test(data.sha256) ||
		(data.minSupportedVersion != null && typeof data.minSupportedVersion !== "string")
	)
		throw new Error("Invalid release");
	const url = new URL(data.url);
	if (url.protocol !== "https:" || url.hostname !== "dl.zethai.cn" || url.username || url.password) {
		throw new Error("Invalid release URL");
	}
	compareVersions(data.version, data.version);
	if (typeof data.minSupportedVersion === "string") compareVersions(data.minSupportedVersion, data.minSupportedVersion);
	return {
		version: data.version,
		versionCode: data.versionCode as number,
		url: data.url,
		sha256: data.sha256,
		...(typeof data.minSupportedVersion === "string" ? { minSupportedVersion: data.minSupportedVersion } : {}),
	};
}

async function checkAndroid(): Promise<UpdateCandidate | null> {
	const { invoke, Channel } = await import("@tauri-apps/api/core");
	const [current, raw] = await Promise.all([
		invoke<{ versionCode: number }>("plugin:android-update|versionCode"),
		invoke<unknown>("plugin:android-update|latest"),
	]);
	if (!Number.isSafeInteger(current.versionCode) || current.versionCode < 1)
		throw new Error("Invalid installed version");
	const release = parseAndroidManifest(raw);
	if (release.versionCode <= current.versionCode) return null;
	return {
		version: release.version,
		required: release.minSupportedVersion ? compareVersions(BUILD_VERSION, release.minSupportedVersion) < 0 : false,
		async download(progress) {
			const onProgress = new Channel<{ downloaded: number; total: number }>((event) =>
				progress(event.downloaded, event.total),
			);
			await invoke("plugin:android-update|download", {
				url: release.url,
				sha256: release.sha256,
				onProgress,
			});
		},
		install: (isCurrent) => {
			if (isCurrent && !isCurrent()) throw new Error("Update cancelled");
			return invoke<void>("plugin:android-update|install", { sha256: release.sha256 });
		},
	};
}
