import { useData, useLocalePreference, useSessionStore } from "@yonder/ui-data";
import { Navigate } from "react-router";
import { LandingView } from "../features/landing/index.ts";
import { BUILD_VERSION } from "../lib/config.ts";
import { defaultMessagePath } from "../lib/default-message-path.ts";
import { isTauri } from "../lib/keychain.ts";
import { SessionPending } from "./splash.tsx";

export function LandingPage() {
	const status = useSessionStore((state) => state.status);
	const booting = useSessionStore((state) => state.booting);
	const { storage } = useData();
	const { setLocale } = useLocalePreference();
	if (isTauri() && (booting || status === "unknown")) return <SessionPending booting={booting} />;
	if (isTauri()) return <Navigate to={status === "signed-in" ? defaultMessagePath() : "/sign-in"} replace />;
	return (
		<LandingView
			version={BUILD_VERSION}
			iosUrl={import.meta.env.VITE_IOS_DOWNLOAD_URL ?? ""}
			appPath={status === "signed-in" ? defaultMessagePath() : null}
			storage={storage}
			setLocale={setLocale}
		/>
	);
}
