import { BrandIcon } from "@yonder/ui-components";
import { Pause, Play } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

type JournalMode = "journal" | "portrait";

interface TraceSource {
	label: string;
	detail: string;
}

const WAVE_BARS = [
	{ id: "w01", height: 28, delay: 0 },
	{ id: "w02", height: 52, delay: 65 },
	{ id: "w03", height: 76, delay: 130 },
	{ id: "w04", height: 44, delay: 195 },
	{ id: "w05", height: 88, delay: 260 },
	{ id: "w06", height: 62, delay: 325 },
	{ id: "w07", height: 36, delay: 390 },
	{ id: "w08", height: 94, delay: 455 },
	{ id: "w09", height: 72, delay: 520 },
	{ id: "w10", height: 48, delay: 585 },
	{ id: "w11", height: 84, delay: 650 },
	{ id: "w12", height: 58, delay: 715 },
	{ id: "w13", height: 40, delay: 780 },
	{ id: "w14", height: 68, delay: 845 },
	{ id: "w15", height: 90, delay: 910 },
	{ id: "w16", height: 50, delay: 975 },
	{ id: "w17", height: 34, delay: 1040 },
	{ id: "w18", height: 60, delay: 1105 },
];
const JOURNAL_BRANDS = [
	"apple-photos",
	"apple-voice-memos",
	"wechat",
	"feishu",
	"apple-notes",
	"tencent-meeting",
] as const;

/** Scene 1: Real Yonder third-person memoir view with playable voice-note waveform and clickable source traces. */
export function WhySection() {
	const { t } = useTranslation();
	const [mode, setMode] = useState<JournalMode>("journal");
	const [selectedSource, setSelectedSource] = useState(1);
	const [playing, setPlaying] = useState(false);

	const sources = t(`landingPage.why.${mode}.sources`, { returnObjects: true }) as TraceSource[];
	const activeSource = Array.isArray(sources) ? (sources[selectedSource] ?? sources[0]) : undefined;

	return (
		<section id="why" className="lp-section" aria-labelledby="lp-why-title">
			<div className="lp-container">
				<div className="lp-split">
					<div className="lp-split-copy">
						<h2 id="lp-why-title">{t("landingPage.why.title")}</h2>
						<p>{t("landingPage.why.lead")}</p>
						<div className="lp-source-strip" aria-hidden="true">
							{JOURNAL_BRANDS.map((brand) => (
								<BrandIcon key={brand} name={brand} size={24} />
							))}
						</div>
					</div>

					<div className="lp-surface lp-journal-card" data-surface="chrome">
						<div className="lp-journal-sky">
							{/* biome-ignore lint/a11y/useSemanticElements: compact view toggle inside the journal card. */}
							<div className="lp-mode-switch lp-mode-switch-light" role="group" aria-label={t("landingPage.nav.why")}>
								<button
									type="button"
									className="lp-mode-btn"
									data-active={mode === "journal" || undefined}
									aria-pressed={mode === "journal"}
									onClick={() => {
										setMode("journal");
										setSelectedSource(1);
									}}
								>
									{t("landingPage.why.modeJournal")}
								</button>
								<button
									type="button"
									className="lp-mode-btn"
									data-active={mode === "portrait" || undefined}
									aria-pressed={mode === "portrait"}
									onClick={() => {
										setMode("portrait");
										setSelectedSource(0);
									}}
								>
									{t("landingPage.why.modePortrait")}
								</button>
							</div>
							<span className="lp-journal-date">{t(`landingPage.why.${mode}.date`)}</span>
						</div>

						<div className="lp-journal-body">
							<div className="lp-journal-entry" key={mode}>
								<p>{t(`landingPage.why.${mode}.body`)}</p>
							</div>

							{/* Interactive voice-memo waveform card */}
							<div className="lp-audio-card" data-playing={playing || undefined}>
								<button
									type="button"
									className="lp-audio-btn"
									aria-pressed={playing}
									aria-label={t(playing ? "landingPage.why.audioPause" : "landingPage.why.audioPlay")}
									onClick={() => setPlaying((prev) => !prev)}
								>
									{playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
								</button>
								<div className="lp-audio-meta">
									<div className="lp-audio-head">
										<strong>{t("landingPage.why.audioTitle")}</strong>
										<span>28:14 / 42:18</span>
									</div>
									<div className="lp-waveform" aria-hidden="true">
										{WAVE_BARS.map((bar) => (
											<span
												key={bar.id}
												className="lp-wave-bar"
												style={{ height: `${bar.height}%`, animationDelay: `${bar.delay}ms` }}
											/>
										))}
									</div>
									<p className="lp-audio-quote">{t("landingPage.why.audioQuote")}</p>
								</div>
							</div>

							{Array.isArray(sources) && sources.length > 0 && (
								<div className="lp-trace-block">
									<div className="lp-trace-pills" role="tablist" aria-label={t("landingPage.why.traceLabel")}>
										{sources.map((item, index) => {
											const active = index === selectedSource;
											return (
												<button
													key={item.label}
													type="button"
													role="tab"
													aria-selected={active}
													className="lp-trace-pill"
													data-active={active || undefined}
													onClick={() => setSelectedSource(index)}
												>
													{item.label}
												</button>
											);
										})}
									</div>
									{activeSource && (
										<div className="lp-trace-detail" role="tabpanel">
											<span>{t("landingPage.why.traceLabel")}</span>
											<p>{activeSource.detail}</p>
										</div>
									)}
								</div>
							)}
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}
