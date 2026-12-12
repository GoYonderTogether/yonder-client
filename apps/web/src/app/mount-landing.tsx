import { createLandingI18n, isLocale, resolveLocale } from "@yonder/ui-i18n/landing";
import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { type LandingStorage, LandingView } from "../features/landing/index.ts";
import { apiBaseUrl, BUILD_VERSION } from "../lib/config.ts";
import { defaultMessagePath } from "../lib/default-message-path.ts";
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

function MarketingPage({ download }: { download: boolean }) {
	const [locale, setLocale] = useState(() => {
		const saved = storage.get("locale");
		return isLocale(saved) ? saved : resolveLocale(navigator.language);
	});
	const i18n = useMemo(() => createLandingI18n(locale), [locale]);
	const [appPath, setAppPath] = useState<string | null>(null);
	useEffect(() => {
		if (download) return;
		let active = true;
		const check = () => {
			void import("@yonder/ui-data/web-session")
				.then(async ({ createWebSessionProbe }) => {
					if (!active) return;
					const signedIn = await createWebSessionProbe(apiBaseUrl({}), BUILD_VERSION, storage)();
					if (active && signedIn) setAppPath(defaultMessagePath());
				})
				.catch(() => {});
		};
		const supportsIdle = typeof window.requestIdleCallback === "function";
		const task = supportsIdle ? window.requestIdleCallback(check, { timeout: 1_000 }) : window.setTimeout(check, 0);
		return () => {
			active = false;
			if (supportsIdle) window.cancelIdleCallback(task);
			else window.clearTimeout(task);
		};
	}, [download]);

	const [params] = useState(() => new URLSearchParams(location.search));
	const connectDevice = download && params.has("connect-device");
	return (
		<I18nextProvider i18n={i18n}>
			<LandingView
				version={BUILD_VERSION}
				iosUrl={import.meta.env.VITE_IOS_DOWNLOAD_URL ?? ""}
				appPath={appPath}
				arrival={download}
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

export function mountLanding(root: HTMLElement, download: boolean) {
	createRoot(root).render(
		<StrictMode>
			<MarketingPage download={download} />
		</StrictMode>,
	);
}
