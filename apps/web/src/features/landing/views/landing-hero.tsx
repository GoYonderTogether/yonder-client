import { Check, MessageSquare, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { LandingStorage } from "../environment.ts";
import { DownloadControls } from "./landing-download.tsx";
import { HeadingText } from "./landing-phrase.tsx";
import type { PublicViewProps } from "./public-layout.tsx";

const SCENARIOS = ["think", "gift", "record", "follow"] as const;

const MEMORY_KINDS = [
	{ key: "photo", tone: "photo" },
	{ key: "voice", tone: "voice" },
	{ key: "chat", tone: "chat" },
	{ key: "place", tone: "place" },
	{ key: "doc", tone: "doc" },
	{ key: "ai", tone: "ai" },
] as const;

/** Opening promise, download actions, and an interactive four-scenario comparison stage. */
export function HeroSection({
	version,
	iosUrl,
	appPath,
	storage,
}: PublicViewProps & { appPath: string | null; storage: LandingStorage }) {
	const { t } = useTranslation();
	const [scenario, setScenario] = useState<(typeof SCENARIOS)[number]>("think");
	const sources = t(`landingPage.hero.scenarios.${scenario}.withSources`, { returnObjects: true }) as string[];

	return (
		<div className="lp-hero-band">
			<section className="lp-container lp-hero" aria-labelledby="lp-hero-title">
				<div className="lp-hero-copy">
					<h1 id="lp-hero-title">
						<HeadingText text={t("landingPage.hero.title")} />
					</h1>
					<p className="lp-hero-lead">{t("landingPage.hero.lead")}</p>
					<DownloadControls version={version} iosUrl={iosUrl} appPath={appPath} storage={storage} />
				</div>

				<section className="lp-stage" aria-label={t("landingPage.hero.compareLabel")}>
					<div className="lp-stage-top">
						<ul className="lp-memory-strip" aria-hidden="true">
							{MEMORY_KINDS.map(({ key, tone }) => (
								<li key={key} className={`lp-mem-pill lp-mem-${tone}`}>
									<span className="lp-mem-dot" />
									{t(`landingPage.hero.memoryKinds.${key}`)}
								</li>
							))}
						</ul>
						<div className="lp-capsules" role="tablist" aria-label={t("landingPage.hero.compareLabel")}>
							{SCENARIOS.map((key) => {
								const active = key === scenario;
								return (
									<button
										key={key}
										type="button"
										role="tab"
										aria-selected={active}
										className="lp-capsule"
										data-active={active || undefined}
										onClick={() => setScenario(key)}
									>
										{t(`landingPage.hero.scenarios.${key}.tab`)}
									</button>
								);
							})}
						</div>
					</div>

					<div className="lp-prompt-bar">
						<span className="lp-prompt-tag">
							<MessageSquare size={14} aria-hidden="true" />
							{t("landingPage.hero.promptLabel")}
						</span>
						<p className="lp-prompt-text">{t(`landingPage.hero.scenarios.${scenario}.prompt`)}</p>
					</div>

					<div className="lp-compare-grid" key={scenario}>
						<article className="lp-compare-col lp-compare-without">
							<header className="lp-compare-head">
								<span className="lp-compare-badge lp-compare-badge-muted" aria-hidden="true">
									<X size={13} />
								</span>
								<h2>{t("landingPage.hero.withoutLabel")}</h2>
							</header>
							<p className="lp-compare-reply">{t(`landingPage.hero.scenarios.${scenario}.withoutReply`)}</p>
							<p className="lp-compare-foot">{t(`landingPage.hero.scenarios.${scenario}.withoutNote`)}</p>
						</article>

						<article className="lp-compare-col lp-compare-with">
							<header className="lp-compare-head">
								<span className="lp-compare-badge lp-compare-badge-accent" aria-hidden="true">
									<Sparkles size={13} />
								</span>
								<h2>{t("landingPage.hero.withLabel")}</h2>
							</header>
							<p className="lp-compare-reply">{t(`landingPage.hero.scenarios.${scenario}.withReply`)}</p>
							<div className="lp-compare-sources">
								<span className="lp-sources-label">
									<Check size={13} aria-hidden="true" />
									{t("landingPage.hero.sourcesLabel")}
								</span>
								<ul>{Array.isArray(sources) && sources.map((source) => <li key={source}>{source}</li>)}</ul>
							</div>
						</article>
					</div>
				</section>
			</section>
		</div>
	);
}
