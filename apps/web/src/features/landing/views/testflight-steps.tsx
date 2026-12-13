import { ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiBaseUrl } from "../../../lib/config.ts";
import { IOS_DOWNLOAD_PATH } from "../downloads.ts";

const store = "https://apps.apple.com/app/testflight/id899247664";
const signIn = `/sign-in?next=${encodeURIComponent(IOS_DOWNLOAD_PATH)}`;

async function confirmBrowserSession(version: string) {
	const { createWebSessionProbe } = await import("@yonder/ui-data/web-session");
	// Never treat a cached expiry as proof when the server cannot confirm the session.
	return createWebSessionProbe(apiBaseUrl({}), version, { get: () => null, set: () => {} })();
}

export function TestFlightSteps({
	signedIn,
	version,
	onOpen,
}: {
	signedIn: boolean | undefined;
	version: string;
	onOpen: ((url: string) => void) | undefined;
}) {
	const { t } = useTranslation();
	const [link, setLink] = useState<string>();
	useEffect(() => {
		let active = true;
		async function load() {
			if (!(signedIn ?? (await confirmBrowserSession(version))) || !active) return;
			const { invitation } = await import("../testflight-invitation.ts");
			if (active && invitation?.startsWith("https://testflight.apple.com/join/")) setLink(invitation);
		}
		void load().catch(() => setLink(undefined));
		return () => {
			active = false;
		};
	}, [signedIn, version]);
	const invitation = signedIn === false ? undefined : link;
	function step(url: string, label: string) {
		const content = (
			<>
				{label}
				<ArrowUpRight size={16} aria-hidden />
			</>
		);
		return onOpen ? (
			<button type="button" onClick={() => onOpen(url)}>
				{content}
			</button>
		) : (
			<a href={url} target="_blank" rel="noopener noreferrer">
				{content}
			</a>
		);
	}
	return (
		<div className="downloads-ios">
			<ol>
				<li>{step(store, t("landing.testFlightStore"))}</li>
				<li>
					{invitation ? (
						step(invitation, t("landing.testFlightInvite"))
					) : (
						<a href={signIn}>{t("landing.testFlightLogin")}</a>
					)}
				</li>
			</ol>
		</div>
	);
}
