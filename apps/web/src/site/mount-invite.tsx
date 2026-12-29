import { resolveLocale } from "@yonder/ui-i18n";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { InviteOnboarding } from "../features/landing/views/invite-onboarding.tsx";
import { BUILD_VERSION } from "../lib/config.ts";
import "../index.css";

const SiteQuota = lazy(async () => ({ default: (await import("./site-quota.tsx")).SiteQuota }));

export function mountInvite(
	root: HTMLElement,
	options: { mode: "invite" | "download" | "login" | "quota"; inviteCode?: string | undefined },
) {
	createRoot(root).render(
		<StrictMode>
			<InviteOnboarding
				mode={options.mode === "quota" ? "login" : options.mode}
				inviteCode={options.inviteCode}
				{...(options.mode === "quota" && {
					signedIn: (account, en) => (
						<Suspense fallback={<p role="status">{en ? "Loading…" : "加载中…"}</p>}>
							<SiteQuota account={account} en={en} />
						</Suspense>
					),
				})}
				version={BUILD_VERSION}
				iosUrl={__YONDER_IOS_DOWNLOAD__}
				locale={resolveLocale(navigator.language)}
			/>
		</StrictMode>,
	);
}
