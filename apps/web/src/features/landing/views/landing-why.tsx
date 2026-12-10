import { useTranslation } from "react-i18next";

const MOMENTS = ["before", "during", "after"] as const;

const SOURCES = [
	{ key: "photo", x: 46, y: 36, tone: "photo" },
	{ key: "voice", x: 46, y: 92, tone: "voice" },
	{ key: "chat", x: 46, y: 148, tone: "chat" },
	{ key: "place", x: 46, y: 204, tone: "place" },
	{ key: "doc", x: 46, y: 260, tone: "doc" },
	{ key: "ai", x: 46, y: 316, tone: "ai" },
] as const;

/** Three moments of friction paired with a diagram of scattered context converging into one hub. */
export function WhySection() {
	const { t } = useTranslation();

	return (
		<section id="why" className="lp-section lp-section-chrome" aria-labelledby="lp-why-title">
			<div className="lp-container">
				<header className="lp-head">
					<h2 id="lp-why-title">{t("landingPage.why.title")}</h2>
					<p>{t("landingPage.why.lead")}</p>
				</header>

				<div className="lp-why-grid">
					<ul className="lp-moments">
						{MOMENTS.map((key) => (
							<li key={key} className="lp-moment">
								<h3>{t(`landingPage.why.moments.${key}.title`)}</h3>
								<p>{t(`landingPage.why.moments.${key}.body`)}</p>
							</li>
						))}
					</ul>

					<div className="lp-hub-panel">
						<svg className="lp-hub-svg" viewBox="0 0 460 352" role="img" aria-label={t("landingPage.why.hubBadge")}>
							{SOURCES.map(({ key, y, tone }) => (
								<g key={key}>
									<path className={`lp-hub-curve lp-hub-curve-${tone}`} d={`M 136 ${y} C 218 ${y}, 228 176, 306 176`} />
									<rect className="lp-hub-source-box" x="12" y={y - 17} width="124" height="34" rx="17" />
									<circle className={`lp-hub-dot lp-hub-dot-${tone}`} cx="30" cy={y} r="4.5" />
									<text className="lp-hub-source-text" x="44" y={y + 4.5}>
										{t(`landingPage.hero.memoryKinds.${key}`)}
									</text>
								</g>
							))}
							<circle className="lp-hub-ring-outer" cx="366" cy="176" r="68" />
							<circle className="lp-hub-ring-inner" cx="366" cy="176" r="46" />
							<text className="lp-hub-core-brand" x="366" y="172" textAnchor="middle">
								Yonder
							</text>
							<text className="lp-hub-core-sub" x="366" y="192" textAnchor="middle">
								Hub
							</text>
						</svg>
						<div className="lp-hub-caption">
							<h3>{t("landingPage.why.hubTitle")}</h3>
							<p>{t("landingPage.why.hubBody")}</p>
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}
