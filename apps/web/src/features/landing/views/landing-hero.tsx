import { useTranslation } from "react-i18next";
import type { LandingStorage } from "../environment.ts";
import { DownloadControls } from "./landing-download.tsx";
import { LandingRealDevices } from "./landing-real-devices.tsx";
import type { PublicViewProps } from "./public-layout.tsx";

/** Above-the-fold promise, low-friction CTA, and a 1:1 dual-device (macOS + iPhone) parallax showcase. */
export function HeroSection({
	version,
	iosUrl,
	appPath,
	storage,
}: PublicViewProps & { appPath: string | null; storage: LandingStorage }) {
	const { t } = useTranslation();

	return (
		<div className="lp-hero-band">
			<section className="lp-container lp-hero" aria-labelledby="lp-hero-title">
				<div className="lp-hero-copy">
					<h1 id="lp-hero-title">{t("landingPage.hero.title")}</h1>
					<p className="lp-hero-lead">{t("landingPage.hero.lead")}</p>
					<DownloadControls version={version} iosUrl={iosUrl} appPath={appPath} storage={storage} />
				</div>

				<LandingRealDevices />
			</section>
		</div>
	);
}
