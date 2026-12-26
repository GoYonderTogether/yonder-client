import { createLandingI18n, isLocale, resolveLocale } from "@yonder/ui-i18n/landing";
import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { type LandingStorage, LandingView } from "../features/landing/index.ts";
import { useDownloadHandoff, useSiteSession } from "../features/landing/site-session.ts";
import { SiteAccountMenu } from "../features/landing/views/site-account.tsx";
import { BUILD_VERSION } from "../lib/config.ts";
import "../index.css";

// These public preferences are available before the application data modules load.
const storage: LandingStorage = {
	get(key) {
		try {
			return localStorage.getItem(`yonder.${key}`);
		} catch {
			return null;
		}
	},
	set(key, value) {
		try {
			localStorage.setItem(`yonder.${key}`, value);
		} catch {
			/* Optional preference. */
		}
	},
	remove(key) {
		try {
			localStorage.removeItem(`yonder.${key}`);
		} catch {
			/* Optional preference. */
		}
	},
};

/**
 * `publicInvitation`: the public site offers TestFlight independently of account status. `inviteCode` comes from a shared `/i/<code>` link and is shown for the app's sign-up.
 */
export interface LandingMountOptions {
	inviteCode?: string | undefined;
	publicInvitation?: boolean;
}

function MarketingPage({ download, inviteCode, publicInvitation }: { download: boolean } & LandingMountOptions) {
	const [locale, setLocale] = useState(() => {
		const saved = publicInvitation ? null : storage.get("locale");
		return isLocale(saved) ? saved : resolveLocale(navigator.language);
	});
	const [account] = useSiteSession(Boolean(publicInvitation));
	const handoff = useDownloadHandoff(account, false);
	const i18n = useMemo(() => createLandingI18n(locale), [locale]);
	const [params] = useState(() => new URLSearchParams(location.search));
	const connectDevice = download && params.has("connect-device");
	return (
		<I18nextProvider i18n={i18n}>
			<LandingView
				version={BUILD_VERSION}
				iosUrl={__YONDER_IOS_DOWNLOAD__}
				arrival={download}
				{...(publicInvitation
					? { signedIn: true, accountMenu: <SiteAccountMenu account={account} en={locale === "en"} login />, handoff }
					: {})}
				{...(inviteCode ? { inviteCode } : {})}
				connectDevice={connectDevice}
				connectorPlatforms={connectDevice ? params.getAll("platform") : []}
				setLocale={(next) => {
					storage.set("locale", next);
					document.documentElement.lang = next;
					setLocale(next);
				}}
			/>
		</I18nextProvider>
	);
}

export function mountLanding(root: HTMLElement, download: boolean, options: LandingMountOptions = {}) {
	createRoot(root).render(
		<StrictMode>
			<MarketingPage download={download} {...options} />
		</StrictMode>,
	);
}
