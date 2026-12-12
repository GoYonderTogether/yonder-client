import { Lock, LockOpen } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HeadingText } from "./landing-phrase.tsx";

const PILLARS = ["local", "gradual", "boundary", "neutral"] as const;

/** Control and interactive privacy wall section. */
export function TrustSection() {
	const { t } = useTranslation();
	const [locked, setLocked] = useState(true);

	return (
		<section id="trust" className="lp-section" aria-labelledby="lp-trust-title">
			<div className="lp-container">
				<div className="lp-trust-top">
					<header className="lp-head">
						<p className="lp-eyebrow">{t("landingPage.nav.trust")}</p>
						<h2 id="lp-trust-title">
							<HeadingText text={t("landingPage.trust.title")} />
						</h2>
						<p>{t("landingPage.trust.lead")}</p>
					</header>

					<div className="lp-privacy-box" data-locked={locked || undefined}>
						<div className="lp-privacy-head">
							<span className="lp-privacy-status">
								{locked ? <Lock size={15} aria-hidden="true" /> : <LockOpen size={15} aria-hidden="true" />}
								{t(locked ? "landingPage.trust.lockOn" : "landingPage.trust.lockOff")}
							</span>
							<button
								type="button"
								className="lp-privacy-btn"
								aria-pressed={locked}
								onClick={() => setLocked((value) => !value)}
							>
								{t(locked ? "landingPage.trust.lockBtnOn" : "landingPage.trust.lockBtnOff")}
							</button>
						</div>
						<p className="lp-privacy-sample">{t("landingPage.trust.lockSample")}</p>
					</div>
				</div>

				<dl className="lp-ledger">
					{PILLARS.map((key) => (
						<div key={key} className="lp-ledger-item">
							<dt>{t(`landingPage.trust.pillars.${key}.title`)}</dt>
							<dd>{t(`landingPage.trust.pillars.${key}.body`)}</dd>
						</div>
					))}
				</dl>
			</div>
		</section>
	);
}
