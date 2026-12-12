import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { DownloadList } from "../features/landing/index.ts";
import { BUILD_VERSION } from "../lib/config.ts";
import { openDeviceDownload } from "../lib/connect-device-native.ts";
import { isTauri } from "../lib/keychain.ts";

export function ConnectDeviceDownloads() {
	const { t } = useTranslation();
	const [params] = useSearchParams();

	return (
		<>
			<p className="px-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
				{t("landing.deviceGuide")}
			</p>
			<DownloadList
				version={BUILD_VERSION}
				iosUrl={import.meta.env.VITE_IOS_DOWNLOAD_URL}
				connectorPlatforms={params.getAll("platform")}
				onNativeOpen={isTauri() ? openDeviceDownload : undefined}
			/>
		</>
	);
}
