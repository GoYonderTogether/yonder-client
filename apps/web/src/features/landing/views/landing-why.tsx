import { useTranslation } from "react-i18next";
import { HeadingText } from "./landing-phrase.tsx";

const STEPS = ["history", "discover", "connector"] as const;

const SOURCES = [
	{ key: "photo", y: 56, tone: "photo" },
	{ key: "voice", y: 114, tone: "voice" },
	{ key: "chat", y: 172, tone: "chat" },
	{ key: "place", y: 230, tone: "place" },
	{ key: "doc", y: 288, tone: "doc" },
	{ key: "ai", y: 346, tone: "ai" },
] as const;

/** Where the six source lines meet the mark: just inside its left arm's outer edge, in the 640 × 400 drawing. */
const MEET = { x: 452, y: 167.5 };

/**
 * The mark, placed in the section's own drawing so the source lines can end on its ink.
 * `MARK_PLACEMENT` maps the logo kit's 512 canvas (mark box x 60.6–434.2, y 73.6–457.8) to a
 * 209 × 215 box at x 400, y 95, so the lines can be drawn in the same coordinates as the mark.
 */
const MARK_PLACEMENT = "translate(366.06 53.78) scale(0.56)";
const MARK_GEOMETRY = "translate(-21.431590039136083 42.94053913643775) rotate(12 256 256)";
const MARK_MASTER =
	"M 350.05859 57.607422 L 256 151.66797 L 173.25391 68.921875 L 105.37305 136.80469 L 196.28516 227.71484 C 203.79965 235.22934 208 245.3729 208 256 L 208 384 L 248 384 L 248 256 C 248 230.54229 258.11587 206.11851 276.11719 188.11719 L 378.34375 85.892578 L 350.05859 57.607422 z M 389.65625 97.207031 L 287.43164 199.43164 C 272.42656 214.43672 264 234.77961 264 256 L 264 384 L 304 384 L 304 256 C 304 245.3729 308.20035 235.22934 315.71484 227.71484 L 417.94141 125.49023 L 389.65625 97.207031 z ";
const MARK_REVERSE =
	"M 351.47266 59.021484 L 256 154.49609 L 171.83984 70.335938 L 106.78711 135.39062 L 197.69922 226.30078 C 205.58824 234.18981 210 244.84323 210 256 L 210 384 L 246 384 L 246 256 C 246 230.01263 256.32728 205.07897 274.70312 186.70312 L 376.92969 84.478516 L 351.47266 59.021484 z M 391.07031 98.621094 L 288.8457 200.8457 C 274.21515 215.47626 266 235.30927 266 256 L 266 384 L 302 384 L 302 256 C 302 244.84323 306.41176 234.18981 314.30078 226.30078 L 416.52734 124.07617 L 391.07031 98.621094 z ";

/** Three proactive-context steps beside the six kinds of trace flowing into the Yonder mark. */
export function WhySection() {
	const { t } = useTranslation();

	return (
		<section id="why" className="lp-section" aria-labelledby="lp-why-title">
			<div className="lp-container">
				<header className="lp-head">
					<p className="lp-eyebrow">{t("landingPage.nav.why")}</p>
					<h2 id="lp-why-title">
						<HeadingText text={t("landingPage.why.title")} />
					</h2>
					<p>{t("landingPage.why.lead")}</p>
				</header>

				<div className="lp-why-grid">
					<div className="lp-why-copy">
						<ol className="lp-moments">
							{STEPS.map((key) => (
								<li key={key} className="lp-moment">
									<span className="lp-moment-num">{t(`landingPage.why.steps.${key}.num`)}</span>
									<div className="lp-moment-copy">
										<h3>{t(`landingPage.why.steps.${key}.title`)}</h3>
										<p>{t(`landingPage.why.steps.${key}.body`)}</p>
									</div>
								</li>
							))}
						</ol>
						{/* The note on the drawing belongs in the text column: nothing is captioned under a visual. */}
						<div className="lp-hub-note">
							<h3>{t("landingPage.why.hubTitle")}</h3>
							<p>{t("landingPage.why.hubBody")}</p>
						</div>
					</div>

					<figure className="lp-hub">
						<svg className="lp-hub-svg" viewBox="0 0 640 400" role="img" aria-label={t("landingPage.why.hubBadge")}>
							{SOURCES.map(({ key, y, tone }) => (
								<g key={key}>
									<path
										className={`lp-hub-curve lp-hub-curve-${tone}`}
										d={`M 128 ${y} C 290 ${y}, 330 ${MEET.y}, ${MEET.x} ${MEET.y}`}
									/>
									<circle className={`lp-hub-dot lp-hub-dot-${tone}`} cx="6" cy={y} r="5" />
									<text className="lp-hub-source-text" x="22" y={y + 5}>
										{t(`landingPage.hero.memoryKinds.${key}`)}
									</text>
								</g>
							))}
							<g transform={MARK_PLACEMENT}>
								<g transform={MARK_GEOMETRY}>
									<path className="lp-hub-mark yonder-logo-master" d={MARK_MASTER} />
									<path className="lp-hub-mark yonder-logo-reverse" d={MARK_REVERSE} />
								</g>
							</g>
						</svg>
					</figure>
				</div>
			</div>
		</section>
	);
}
