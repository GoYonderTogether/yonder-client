import { BrandIcon, FileGlyph } from "@yonder/ui-components";
import { Check } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

const QUEUE_ROWS = [
	{ key: "deck", tone: "ready", fileType: "pdf" as const, brands: ["wechat", "apple-voice-memos"] as const },
	{ key: "reminder", tone: "scheduled", fileType: "text" as const, brands: ["apple-calendar", "wechat"] as const },
	{ key: "recap", tone: "calm", fileType: "word" as const, brands: ["apple-photos", "apple-notes"] as const },
] as const;

type QueueKey = (typeof QUEUE_ROWS)[number]["key"];

/** Scene 2: Real Yonder split-pane background queue + live prepared document preview. */
export function SpacesSection() {
	const { t } = useTranslation();
	const [selected, setSelected] = useState<QueueKey>("deck");
	const [confirmed, setConfirmed] = useState(false);

	const activeRow = QUEUE_ROWS.find((row) => row.key === selected) ?? QUEUE_ROWS[0];

	return (
		<section id="spaces" className="lp-section" aria-labelledby="lp-spaces-title">
			<div className="lp-container">
				<div className="lp-split lp-split-reverse">
					<div className="lp-split-copy">
						<h2 id="lp-spaces-title">{t("landingPage.spaces.title")}</h2>
						<p>{t("landingPage.spaces.lead")}</p>
					</div>

					<div className="lp-surface lp-workspace-card">
						<div className="lp-workspace-list" data-surface="chrome">
							<header className="lp-queue-head">
								<strong>{t("landingPage.spaces.streamTitle")}</strong>
								<span>{t("landingPage.spaces.streamSub")}</span>
							</header>

							<div className="lp-queue-list" role="tablist" aria-label={t("landingPage.spaces.streamTitle")}>
								{QUEUE_ROWS.map(({ key, tone }) => {
									const active = selected === key;
									return (
										<button
											key={key}
											type="button"
											role="tab"
											aria-selected={active}
											className="lp-queue-btn"
											data-active={active || undefined}
											onClick={() => setSelected(key)}
										>
											<span className={`lp-queue-status lp-queue-status-${tone}`}>
												<span className="lp-status-dot" aria-hidden="true" />
												{t(`landingPage.spaces.rows.${key}.status`)}
											</span>
											<strong>{t(`landingPage.spaces.rows.${key}.title`)}</strong>
											<span className="lp-queue-meta">{t(`landingPage.spaces.rows.${key}.meta`)}</span>
										</button>
									);
								})}
							</div>
						</div>

						<div className="lp-workspace-detail" role="tabpanel" key={selected}>
							<span className="lp-detail-label">{t("landingPage.spaces.detailTitle")}</span>
							<div className="lp-detail-doc">
								<FileGlyph type={activeRow.fileType} size={32} />
								<div>
									<strong>{t(`landingPage.spaces.rows.${selected}.docName`)}</strong>
									<span>{t(`landingPage.spaces.rows.${selected}.docTag`)}</span>
								</div>
							</div>
							<p className="lp-detail-note">{t(`landingPage.spaces.rows.${selected}.preview`)}</p>
							<div className="lp-detail-foot">
								<div className="lp-detail-brands" aria-hidden="true">
									{activeRow.brands.map((brand) => (
										<BrandIcon key={brand} name={brand} size={20} />
									))}
								</div>
								<button
									type="button"
									className="lp-confirm-btn"
									data-confirmed={confirmed || undefined}
									aria-pressed={confirmed}
									onClick={() => setConfirmed((prev) => !prev)}
								>
									{confirmed ? <Check size={14} aria-hidden="true" /> : null}
									{t(confirmed ? "landingPage.spaces.confirmedBtn" : "landingPage.spaces.confirmBtn")}
								</button>
							</div>
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}
