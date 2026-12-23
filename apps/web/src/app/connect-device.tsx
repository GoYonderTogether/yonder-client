import type { DeviceSummary } from "@yonder/protocol";

const DEVICE_DOWNLOAD_PLATFORMS = ["macos", "windows", "android", "ios"] as const;

export function useConnectDevice(section: "devices" | "connectors", onOpen: (path: string) => void) {
	function onAddDevice(platforms: readonly DeviceSummary["platform"][] = []) {
		const params = new URLSearchParams();
		for (const platform of DEVICE_DOWNLOAD_PLATFORMS) {
			if (platforms.includes(platform)) params.append("platform", platform);
		}
		if (platforms.length && !params.has("platform")) params.set("platform", "unavailable");
		const query = params.toString();
		onOpen(`/me/${section}/connect${query ? `?${query}` : ""}`);
	}

	return { onAddDevice };
}
