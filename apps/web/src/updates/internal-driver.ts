import { BUILD_VERSION } from "../lib/config.ts";
import { type UpdateCandidate, UpdateInstallError, type UpdatePlatform } from "./state.ts";
import { compareVersions } from "./version.ts";

function valid(ok: unknown): asserts ok {
	if (!ok) throw new Error("Invalid internal update");
}

function newer(version: string) {
	valid(typeof version === "string" && /^0\.(0|[1-9]\d{0,4})\.[1-9]\d{7}$/.test(version));
	return compareVersions(version, BUILD_VERSION) > 0;
}

interface Metadata {
	rid: number;
	currentVersion: string;
	version: string;
}

async function checkDesktop(): Promise<UpdateCandidate | null> {
	const { invoke } = await import("@tauri-apps/api/core");
	function desktop(manifest: Record<string, number> | null, expectedVersion: string) {
		return invoke<Metadata | null>("restore_channel_update", { manifest, expectedVersion, returningToStable: false });
	}
	const release = await desktop(null, "");
	if (release === null) return null;
	const { rid, currentVersion, version } = release;
	valid(Number.isSafeInteger(rid) && rid >= 0 && typeof version === "string");
	let closed = false;
	let ready = false;
	async function close() {
		if (!closed) {
			closed = true;
			await desktop({ internalClose: rid }, version);
		}
	}
	try {
		valid(currentVersion === BUILD_VERSION);
		if (!newer(version)) {
			await close();
			return null;
		}
	} catch (error) {
		await close().catch(() => undefined);
		throw error;
	}
	return {
		version,
		required: false,
		close,
		async download() {
			valid(!closed);
			const next = await desktop({ internalDownload: rid }, version);
			valid(!closed && next?.rid === rid && next.version === version && next.currentVersion === currentVersion);
			ready = true;
		},
		async install(isCurrent) {
			valid(ready && !closed && (!isCurrent || isCurrent()));
			const { invokeMeetingRecorder } = await import("../lib/meeting-recorder.ts");
			valid(!closed && (!isCurrent || isCurrent()));
			await invokeMeetingRecorder("interrupt_for_restart", {}).catch(() => {
				throw new UpdateInstallError("recording");
			});
			try {
				valid(!closed && (!isCurrent || isCurrent()));
				// The native command owns installation and process restart.
				valid((await desktop({ internalInstall: rid }, version)) === null);
			} catch (error) {
				await invokeMeetingRecorder("interrupt_for_restart", { restore: true }).catch(() => undefined);
				throw error;
			}
		},
	};
}

interface AndroidRelease {
	version: string;
	versionCode: number;
	sha256: string;
	size: number;
}
async function checkAndroid(): Promise<UpdateCandidate | null> {
	const { Channel, invoke } = await import("@tauri-apps/api/core");
	const { versionCode: current } = await invoke<{ versionCode: number }>("plugin:android-update|versionCode");
	valid(Number.isSafeInteger(current) && current > 0);
	const release = await invoke<AndroidRelease | null>("plugin:android-update|latest");
	if (release === null) return null;
	const { version, versionCode, sha256, size } = release;
	valid(
		Number.isSafeInteger(versionCode) &&
			versionCode > 0 &&
			Number.isSafeInteger(size) &&
			size > 0 &&
			size <= 512 * 1024 * 1024 &&
			typeof sha256 === "string" &&
			/^[a-f0-9]{64}$/.test(sha256),
	);
	if (!newer(version) || versionCode <= current) return null;
	valid(Number(version.split(".")[2]) === versionCode);
	let ready = false;
	return {
		version,
		required: false,
		packageKey: sha256,
		async download(progress) {
			let active = true;
			const onProgress = new Channel<{ downloaded: number; total: number }>(({ downloaded, total }) => {
				if (active && total === size && Number.isSafeInteger(downloaded) && downloaded >= 0 && downloaded <= size)
					progress(downloaded, total);
			});
			try {
				await invoke<void>("plugin:android-update|download", { sha256, onProgress });
				ready = true;
			} finally {
				active = false;
			}
		},
		async install(isCurrent) {
			valid(ready && (!isCurrent || isCurrent()));
			await invoke<void>("plugin:android-update|install", { sha256 });
		},
	};
}

export function checkInternal(platform: UpdatePlatform) {
	return platform === "desktop" ? checkDesktop() : checkAndroid();
}
