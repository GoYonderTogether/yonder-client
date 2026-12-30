import { type DownloadPlatform, detectEnvironment } from "./environment.ts";

export const IOS_DOWNLOAD_PATH = "/download?platform=ios";

// Menu IDs and the public catalog must never carry the TestFlight invitation itself.
export function publicIosDownload(url?: string) {
	const value = url?.trim();
	return value?.startsWith("https://testflight.apple.com/") ? IOS_DOWNLOAD_PATH : value || null;
}

export interface DownloadEntry {
	platform: DownloadPlatform;
	version: string | null;
	url: string | null;
}

export function createDownloadCatalog(
	version: string,
	options: { iosUrl?: string } = {},
): Record<DownloadPlatform, DownloadEntry> {
	const publicBase = "https://dl.zethai.cn";
	const desktop = `${publicBase}/desktop/${version}/Yonder_${version}`;
	return {
		macos: { platform: "macos", version, url: `${desktop}_aarch64.dmg` },
		windows: { platform: "windows", version, url: `${desktop}_x64-setup.exe` },
		android: { platform: "android", version: null, url: `${publicBase}/android/yonder-android.apk` },
		ios: { platform: "ios", version: null, url: publicIosDownload(options.iosUrl) },
		web: { platform: "web", version: null, url: null },
	};
}

/** A manual download for a second device never changes this device’s primary action. */
export function resolveDownload(version: string, iosUrl?: string, connectorPlatforms: readonly string[] = []) {
	const environment = detectEnvironment(navigator.userAgent, navigator.maxTouchPoints);
	const catalog = createDownloadCatalog(version, iosUrl ? { iosUrl } : {});
	if (environment.type === "unsupported-windows") catalog.windows.url = null;
	const entry = environment.type === "browser" && environment.platform !== "web" ? catalog[environment.platform] : null;
	const recommended =
		entry?.url && (!connectorPlatforms.length || connectorPlatforms.includes(entry.platform)) ? entry : null;
	const testFlightPath = catalog.ios.url === IOS_DOWNLOAD_PATH ? IOS_DOWNLOAD_PATH : null;
	// A public invitation needs the two installation steps before leaving the page.
	const directUrl = recommended?.url === testFlightPath ? null : recommended?.url;
	return { environment, catalog, recommended, testFlightPath, href: directUrl ?? "#get" };
}
