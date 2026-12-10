import { useLocalePreference } from "@yonder/ui-data";
import { useSearchParams } from "react-router";
import { DownloadView } from "../features/landing/index.ts";
import { BUILD_VERSION } from "../lib/config.ts";

export function DownloadPage() {
	const [params] = useSearchParams();
	const language = useLocalePreference();
	return (
		<DownloadView
			{...language}
			version={BUILD_VERSION}
			iosUrl={import.meta.env.VITE_IOS_DOWNLOAD_URL ?? ""}
			connectDevice={params.has("connect-device")}
			connectorPlatforms={params.getAll("platform")}
		/>
	);
}
