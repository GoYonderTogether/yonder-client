import { BrandIcon, Switch } from "@yonder/ui-components";
import { Lock, LockOpen } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

const PILLARS = ["local", "gradual", "boundary", "neutral"] as const;
const ECOSYSTEM_BRANDS = [
	"wechat",
	"feishu",
	"qq",
	"apple-photos",
	"apple-voice-memos",
	"apple-notes",
	"apple-calendar",
	"tencent-meeting",
] as const;

/** Minimal trust section using Yonder's real Switch control, privacy mask, and official connector icons. */
export function TrustSection() {
	const { t } = useTranslation();
	const [locked, setLocked] = useState(true);

	return (
		<section id="trust" className="lp-section" aria-labelledby="lp-trust-title">
			<div className="lp-container">
				<div className="lp-trust-top">
					<div className="lp-split-copy">
						<h2 id="lp-trust-title">{t("landingPage.trust.title")}</h2>
						<p>{t("landingPage.trust.lead")}</p>
					</div>

					<div className="lp-privacy-box" data-locked={locked || undefined}>
						<div className="lp-privacy-head">
							<span className="lp-privacy-status">
								{locked ? <Lock size={14} aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />}
								{t(locked ? "landingPage.trust.lockOn" : "landingPage.trust.lockOff")}
							</span>
							<Switch
								checked={locked}
								onChange={(event) => setLocked(event.target.checked)}
								aria-label={t("landingPage.trust.lockSwitchLabel")}
							/>
						</div>
						<p className="lp-privacy-sample" data-shielded={locked || undefined}>
							{t("landingPage.trust.lockSample")}
						</p>
					</div>
				</div>

				<div className="lp-ecosystem-bar">
					<span>{t("landingPage.trust.sourcesHeading")}</span>
					<div className="lp-ecosystem-icons" aria-hidden="true">
						{ECOSYSTEM_BRANDS.map((brand) => (
							<BrandIcon key={brand} name={brand} size={26} />
						))}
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
