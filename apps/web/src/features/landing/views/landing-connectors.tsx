import { Badge, BrandIcon, ListGroup, ListRow } from "@yonder/ui-components";
import { Check, Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

/** Scene 2: Proactive gap detection + on-the-spot dedicated connector suggestion card. */
export function ConnectorsSection() {
	const { t } = useTranslation();
	const [approved, setApproved] = useState(false);

	return (
		<section id="connectors" className="lp-section" aria-labelledby="lp-connectors-title">
			<div className="lp-container">
				<div className="lp-split">
					<div className="lp-split-copy">
						<h2 id="lp-connectors-title">{t("landingPage.connectors.title")}</h2>
						<p>{t("landingPage.connectors.lead")}</p>
					</div>

					<div className="lp-surface lp-connector-card" data-surface="chrome">
						<div className="lp-connector-head">
							<Badge tone="accent">
								<Sparkles size={12} aria-hidden="true" />
								{t("landingPage.connectors.cardBadge")}
							</Badge>
							<div className="lp-connector-steps" aria-hidden="true">
								<span data-done="true">{t("landingPage.connectors.stepDetect")}</span>
								<span data-done="true">{t("landingPage.connectors.stepBuild")}</span>
								<span data-done={approved || undefined}>{t("landingPage.connectors.stepSync")}</span>
							</div>
						</div>

						<div className="lp-connector-body">
							<h3>{t("landingPage.connectors.cardTitle")}</h3>
							<p className="lp-connector-desc">{t("landingPage.connectors.cardBody")}</p>

							<ListGroup>
								<ListRow
									leading={<BrandIcon name="apple-voice-memos" size={22} />}
									title={t("landingPage.connectors.sourceVoice")}
									trailing={<Badge tone={approved ? "accent" : "neutral"}>{approved ? "✓" : "+"}</Badge>}
									onClick={() => setApproved(true)}
								/>
								<ListRow
									leading={<BrandIcon name="apple-notes" size={22} />}
									title={t("landingPage.connectors.sourceNotes")}
									trailing={<Badge tone={approved ? "accent" : "neutral"}>{approved ? "✓" : "+"}</Badge>}
									onClick={() => setApproved(true)}
								/>
							</ListGroup>

							<div className="lp-connector-foot">
								<div className="lp-detail-brands" aria-hidden="true">
									<BrandIcon name="wechat" size={20} />
									<BrandIcon name="feishu" size={20} />
									<BrandIcon name="apple-voice-memos" size={20} />
									<BrandIcon name="apple-notes" size={20} />
								</div>
								<button
									type="button"
									className="lp-confirm-btn"
									data-confirmed={approved || undefined}
									aria-pressed={approved}
									onClick={() => setApproved((prev) => !prev)}
								>
									{approved ? <Check size={14} aria-hidden="true" /> : null}
									{t(approved ? "landingPage.connectors.approvedBtn" : "landingPage.connectors.approveBtn")}
								</button>
							</div>
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}
