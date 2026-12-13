import { useLocalePreference, useSessionStore } from "@yonder/ui-data";
import { Navigate, useSearchParams } from "react-router";
import { LandingView } from "../features/landing/index.ts";
import { BUILD_VERSION } from "../lib/config.ts";
import { openDeviceDownload } from "../lib/connect-device-native.ts";
import { defaultMessagePath } from "../lib/default-message-path.ts";
import { isTauri } from "../lib/keychain.ts";
import { SessionPending } from "./splash.tsx";

export function LandingPage({ download = false }: { download?: boolean }) {
	const [params] = useSearchParams();
	const connectDevice = download && params.has("connect-device");
	const native = isTauri();
	const status = useSessionStore((state) => state.status);
	const booting = useSessionStore((state) => state.booting);
	const { setLocale } = useLocalePreference();
	if (native && !download) {
		if (booting || status === "unknown") return <SessionPending booting={booting} />;
		return <Navigate to={status === "signed-in" ? defaultMessagePath() : "/sign-in"} replace />;
	}
	return (
		<LandingView
			version={BUILD_VERSION}
			iosUrl={__YONDER_IOS_DOWNLOAD__}
			signedIn={status === "signed-in"}
			setLocale={setLocale}
			arrival={download}
			connectDevice={connectDevice}
			connectorPlatforms={connectDevice ? params.getAll("platform") : []}
			onNativeOpen={native ? openDeviceDownload : undefined}
		/>
	);
}
