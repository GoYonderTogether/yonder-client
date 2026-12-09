import { Lock, LockOpen } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

const PILLARS = ["gradual", "privacy", "boundary", "neutral"] as const;
const STEPS = ["understand", "afford", "gateway"] as const;

/** Control and privacy wall section, paired with the three-stage product path. */
export function TrustSection() {
	const { t } = useTranslation();
	const [locked, setLocked] = useState(true);

	return (
		<section id="trust" className="lp-section lp-section-chrome" aria-labelledby="lp-trust-title">
			<div className="lp-container">
				<div className="lp-trust-top">
					<header className="lp-head">
						<h2 id="lp-trust-title">{t("landingPage.trust.title")}</h2>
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

export function PathSection() {
	const { t } = useTranslation();

	return (
		<section id="path" className="lp-section" aria-labelledby="lp-path-title">
			<div className="lp-container">
				<header className="lp-head">
					<h2 id="lp-path-title">{t("landingPage.path.title")}</h2>
					<p>{t("landingPage.path.lead")}</p>
				</header>

				<ol className="lp-path-steps">
					{STEPS.map((key) => (
						<li key={key} className="lp-path-step">
							<span className="lp-path-num">{t(`landingPage.path.steps.${key}.num`)}</span>
							<h3>{t(`landingPage.path.steps.${key}.title`)}</h3>
							<p>{t(`landingPage.path.steps.${key}.body`)}</p>
						</li>
					))}
				</ol>
			</div>
		</section>
	);
}
