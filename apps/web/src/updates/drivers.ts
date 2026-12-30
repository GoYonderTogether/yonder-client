import { ApiError, NetworkError } from "@yonder/api-client";
import { BUILD_VERSION, internalBuild, NATIVE_BUILD_CHANNEL } from "../lib/config.ts";
import { isTauri } from "../lib/keychain.ts";
import { isWindowsDesktopShell } from "../lib/platform.ts";
import { type UpdateCandidate, type UpdateDriver, UpdateInstallError, type UpdatePlatform } from "./state.ts";
import type { UpdateOffer } from "./update-offer.ts";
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

type ReadOffer = (signal?: AbortSignal) => Promise<UpdateOffer | null>;

async function checkOffer(readOffer: ReadOffer): Promise<UpdateOffer | null> {
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			controller.abort();
			reject(new Error("Update offer check timed out"));
		}, 12_000);
	});
	try {
		// The request may be waiting for a shared session refresh, which is not cancelled by its signal.
		const read = readOffer(controller.signal).catch((error) => {
			if (
				!controller.signal.aborted &&
				(error instanceof NetworkError || (error instanceof ApiError && [502, 503, 504].includes(error.status)))
			)
				return readOffer(controller.signal);
			throw error;
		});
		return await Promise.race([read, timeout]);
	} finally {
		clearTimeout(timer);
	}
}

// Promotion changes the release ID, but can keep the exact signed artifact.
function packageKey(offer: UpdateOffer | null) {
	if (!offer?.manifest || offer.manifest.version !== offer.version) return null;
	const { platform, version, manifest } = offer;
	if (platform === "android") {
		const { url, sha256, versionCode } = parseAndroidManifest(manifest);
		return JSON.stringify([platform, version, url, sha256, versionCode]);
	}
	if (platform !== "macos" && platform !== "windows") return null;
	const target = platform === "macos" ? "darwin-aarch64" : "windows-x86_64";
	const entry = (manifest.platforms as Record<string, unknown> | undefined)?.[target];
	if (!entry || typeof entry !== "object" || !("url" in entry) || !("signature" in entry)) return null;
	const { url, signature } = entry;
	if (typeof url !== "string" || !url.trim() || typeof signature !== "string" || !signature.trim()) return null;
	return JSON.stringify([platform, version, url, signature]);
}

export function updateDriver(platform: UpdatePlatform, readOffer?: ReadOffer): UpdateDriver {
	return {
		platform,
		async check() {
			if (import.meta.env.VITE_YONDER_ENVIRONMENT === "internal") {
				if (updaterPlatform() !== platform) return null;
				const { checkInternal } = await import("./internal-driver.ts");
				return checkInternal(platform);
			}
			const offer = readOffer ? await checkOffer(readOffer) : null;
			if (readOffer && !offer?.manifest) return null;
			const candidate = await (platform === "desktop" ? checkDesktop(offer) : checkAndroid(offer));
			if (!candidate || !offer || !readOffer) return candidate;
			const key = packageKey(offer);
			if (!key || candidate.version !== offer.version) {
				await candidate.close?.();
				throw new Error("Invalid update package");
			}
			return {
				...candidate,
				packageKey: key,
				async install(isCurrent) {
					if (!candidate.isInstalled?.()) {
						const current = await checkOffer(readOffer)
							.then(packageKey)
							.catch(() => null);
						if (current !== key) throw new UpdateInstallError("offer");
					}
					await candidate.install?.(isCurrent);
				},
			};
		},
	};
}

async function checkDesktop(offer: UpdateOffer | null): Promise<UpdateCandidate | null> {
	const updater = await import("@tauri-apps/plugin-updater");
	let update: Awaited<ReturnType<typeof updater.check>>;
	if (offer?.manifest) {
		const { invoke } = await import("@tauri-apps/api/core");
		const metadata = await invoke<ConstructorParameters<typeof updater.Update>[0] | null>("restore_channel_update", {
			manifest: offer.manifest,
			expectedVersion: offer.version,
			returningToStable: NATIVE_BUILD_CHANNEL === "beta" && offer.channel === "stable",
		});
		update = metadata ? new updater.Update(metadata) : null;
	} else {
		update = await updater.check();
	}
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

async function checkAndroid(offer: UpdateOffer | null): Promise<UpdateCandidate | null> {
	const { invoke, Channel } = await import("@tauri-apps/api/core");
	const [current, raw] = await Promise.all([
		invoke<{ versionCode: number }>("plugin:android-update|versionCode"),
		offer?.manifest ?? invoke<unknown>("plugin:android-update|latest"),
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
