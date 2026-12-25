import { isLocale, type Locale, resolveLocale } from "@yonder/ui-i18n";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { InviteOnboarding } from "../features/landing/views/invite-onboarding.tsx";
import { BUILD_VERSION } from "../lib/config.ts";
import "../index.css";

function readInitialLocale(): Locale {
	try {
		const saved = localStorage.getItem("yonder.locale");
		if (isLocale(saved)) return saved;
	} catch {
		// Ignore locked storage.
	}
	return resolveLocale(navigator.language);
}

function InviteApp({ mode, inviteCode }: { mode: "invite" | "download"; inviteCode?: string | undefined }) {
	const [locale, setLocaleState] = useState<Locale>(readInitialLocale);
	const setLocale = (next: Locale) => {
		try {
			localStorage.setItem("yonder.locale", next);
		} catch {
			// Ignore locked storage.
		}
		document.documentElement.lang = next;
		setLocaleState(next);
	};
	return (
		<InviteOnboarding
			mode={mode}
			inviteCode={inviteCode}
			version={BUILD_VERSION}
			iosUrl={__YONDER_IOS_DOWNLOAD__}
			locale={locale}
			setLocale={setLocale}
		/>
	);
}

export function mountInvite(
	root: HTMLElement,
	options: { mode: "invite" | "download"; inviteCode?: string | undefined },
) {
	createRoot(root).render(
		<StrictMode>
			<InviteApp mode={options.mode} inviteCode={options.inviteCode} />
		</StrictMode>,
	);
}
