import { type DownloadPlatform, detectEnvironment } from "./environment.ts";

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
		ios: { platform: "ios", version: null, url: options.iosUrl?.trim() || null },
		web: { platform: "web", version, url: "/messages" },
	};
}

/** A manual download for a second device never changes this device’s primary action. */
export function resolveDownload(version: string, iosUrl?: string, connectorPlatforms: readonly string[] = []) {
	const environment = detectEnvironment(navigator.userAgent, navigator.maxTouchPoints);
	const catalog = createDownloadCatalog(version, iosUrl ? { iosUrl } : {});
	const entry = environment.type === "browser" && environment.platform !== "web" ? catalog[environment.platform] : null;
	const recommended =
		entry?.url && (!connectorPlatforms.length || connectorPlatforms.includes(entry.platform)) ? entry : null;
	const testFlightUrl = catalog.ios.url?.startsWith("https://testflight.apple.com/join/") ? catalog.ios.url : null;
	// A public invitation needs the two installation steps before leaving the page.
	const directUrl = recommended?.url === testFlightUrl ? null : recommended?.url;
	return { environment, catalog, recommended, testFlightUrl, href: directUrl ?? "#get" };
}
