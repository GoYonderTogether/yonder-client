import { resolveLocale } from "@yonder/ui-i18n";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { InviteOnboarding } from "../features/landing/views/invite-onboarding.tsx";
import { BUILD_VERSION } from "../lib/config.ts";
import "../index.css";

export function mountInvite(
	root: HTMLElement,
	options: { mode: "invite" | "download" | "login"; inviteCode?: string | undefined },
) {
	createRoot(root).render(
		<StrictMode>
			<InviteOnboarding
				{...options}
				version={BUILD_VERSION}
				iosUrl={__YONDER_IOS_DOWNLOAD__}
				locale={resolveLocale(navigator.language)}
			/>
		</StrictMode>,
	);
}
