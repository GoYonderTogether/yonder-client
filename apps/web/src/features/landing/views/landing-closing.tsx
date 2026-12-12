import { AppIcon } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";
import { LANDING_PLATFORM_ICONS } from "./landing-platform-icons.ts";

/** Restrained closing section with the real Yonder AppIcon, supported platforms, and low-friction actions. */
export function ClosingSection({ appPath }: { appPath: string | null }) {
	const { t } = useTranslation();

	return (
		<section id="get" className="lp-closing" aria-labelledby="lp-get-title">
			<div className="lp-container lp-closing-inner">
				<div className="lp-mark" aria-hidden="true">
					<AppIcon size={64} />
				</div>
				<h2 id="lp-get-title">{t("landingPage.closing.title")}</h2>
				<p className="lp-closing-lead">{t("landingPage.closing.lead")}</p>
				<ul className="lp-platform-row" aria-label={t("landingPage.closing.platforms")}>
					{Object.entries(LANDING_PLATFORM_ICONS).map(([key, Icon]) => (
						<li key={key}>
							<Icon size={16} aria-hidden="true" />
							{t(`landing.platforms.${key}`)}
						</li>
					))}
				</ul>
				<div className="lp-actions">
					<a className={`lp-action ${appPath ? "lp-action-secondary" : "lp-action-primary"}`} href="/download">
						{t("landingPage.closing.get")}
					</a>
					<a
						className={`lp-action ${appPath ? "lp-action-primary" : "lp-action-secondary"}`}
						href={appPath ?? "/sign-in"}
					>
						{t(appPath ? "landingPage.openApp" : "landingPage.closing.signIn")}
					</a>
				</div>
			</div>
		</section>
	);
}
