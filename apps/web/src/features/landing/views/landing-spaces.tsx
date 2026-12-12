import { Avatar } from "@yonder/ui-components";
import { ArrowUp, BookOpen, CheckCircle2, Clock, ListChecks, MessageCircle, Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HeadingText } from "./landing-phrase.tsx";

const SPACES = [
	{ key: "portrait", Icon: BookOpen },
	{ key: "ai", Icon: MessageCircle },
	{ key: "tasks", Icon: ListChecks },
] as const;

type SpaceKey = (typeof SPACES)[number]["key"];

/** Interactive showcase focused on the third-person perspective, main assistant, and restrained follow-ups. */
export function SpacesSection() {
	const { t } = useTranslation();
	const [active, setActive] = useState<SpaceKey>("portrait");
	const [readingMode, setReadingMode] = useState<"journal" | "portrait">("journal");

	return (
		<section id="spaces" className="lp-section" aria-labelledby="lp-spaces-title">
			<div className="lp-container">
				<header className="lp-head">
					<p className="lp-eyebrow">{t("landingPage.nav.spaces")}</p>
					<h2 id="lp-spaces-title">
						<HeadingText text={t("landingPage.spaces.title")} />
					</h2>
					<p>{t("landingPage.spaces.lead")}</p>
				</header>

				<div className="lp-capsules lp-spaces-tabs" role="tablist" aria-label={t("landingPage.spaces.tabsLabel")}>
					{SPACES.map(({ key, Icon }) => {
						const isSelected = key === active;
						return (
							<button
								key={key}
								type="button"
								role="tab"
								aria-selected={isSelected}
								className="lp-capsule"
								data-active={isSelected || undefined}
								onClick={() => setActive(key)}
							>
								<Icon size={15} aria-hidden="true" />
								{t(`landingPage.spaces.items.${key}.label`)}
							</button>
						);
					})}
				</div>

				<div className="lp-space-stage" role="tabpanel">
					<div className="lp-space-copy">
						<p className="lp-space-question">{t(`landingPage.spaces.items.${active}.question`)}</p>
						<h3>{t(`landingPage.spaces.items.${active}.label`)}</h3>
						<p className="lp-space-body">{t(`landingPage.spaces.items.${active}.body`)}</p>
					</div>

					<div className="lp-space-frame">
						{active === "portrait" && (
							<div className="lp-mock-memory">
								{/* biome-ignore lint/a11y/useSemanticElements: two toggle buttons; a fieldset would add a legend the mock does not have. */}
								<div className="lp-view-switch" role="group" aria-label={t("landingPage.spaces.items.portrait.label")}>
									<button
										type="button"
										className="lp-view-btn"
										data-active={readingMode === "journal" || undefined}
										aria-pressed={readingMode === "journal"}
										onClick={() => setReadingMode("journal")}
									>
										{t("landingPage.spaces.items.portrait.modeJournal")}
									</button>
									<button
										type="button"
										className="lp-view-btn"
										data-active={readingMode === "portrait" || undefined}
										aria-pressed={readingMode === "portrait"}
										onClick={() => setReadingMode("portrait")}
									>
										{t("landingPage.spaces.items.portrait.modePortrait")}
									</button>
								</div>
								<div className="lp-timeline-item" key={readingMode}>
									<span className="lp-timeline-rail" aria-hidden="true" />
									<div className="lp-timeline-card">
										<div className="lp-timeline-head">
											<strong>
												{t(
													readingMode === "journal"
														? "landingPage.spaces.items.portrait.journalTitle"
														: "landingPage.spaces.items.portrait.portraitTitle",
												)}
											</strong>
											<span>{t("landingPage.spaces.items.portrait.cardAction")}</span>
										</div>
										<p>
											{t(
												readingMode === "journal"
													? "landingPage.spaces.items.portrait.journalBody"
													: "landingPage.spaces.items.portrait.portraitBody",
											)}
										</p>
										<div className="lp-timeline-foot">
											<span className="lp-mem-dot lp-mem-dot-photo" />
											<span className="lp-mem-dot lp-mem-dot-voice" />
											<span className="lp-mem-dot lp-mem-dot-chat" />
											<span>
												{t(
													readingMode === "journal"
														? "landingPage.spaces.items.portrait.journalSource"
														: "landingPage.spaces.items.portrait.portraitSource",
												)}
											</span>
										</div>
									</div>
								</div>
							</div>
						)}

						{active === "ai" && (
							<div className="lp-mock-ai">
								<div className="lp-mock-bar">
									<Avatar name="Yonder" kind="bot" face={1} size={32} />
									<div>
										<strong>{t("landingPage.spaces.items.ai.demoTitle")}</strong>
										<span>{t("landingPage.spaces.items.ai.demoSub")}</span>
									</div>
								</div>
								<div className="lp-mock-thread">
									<p className="lp-bubble lp-bubble-out">{t("landingPage.spaces.items.ai.demoPrompt")}</p>
									<p className="lp-bubble lp-bubble-in">{t("landingPage.spaces.items.ai.demoReply")}</p>
								</div>
								<div className="lp-mock-composer" aria-hidden="true">
									<span>{t("landingPage.spaces.items.ai.composerHint")}</span>
									<span className="lp-mock-send">
										<ArrowUp size={15} />
									</span>
								</div>
							</div>
						)}

						{active === "tasks" && (
							<ul className="lp-mock-tasks">
								<li>
									<Sparkles size={16} aria-hidden="true" className="lp-task-ask" />
									<div>
										<strong>{t("landingPage.spaces.items.tasks.row1Title")}</strong>
										<span>{t("landingPage.spaces.items.tasks.row1Meta")}</span>
									</div>
								</li>
								<li>
									<Clock size={16} aria-hidden="true" className="lp-task-watch" />
									<div>
										<strong>{t("landingPage.spaces.items.tasks.row2Title")}</strong>
										<span>{t("landingPage.spaces.items.tasks.row2Meta")}</span>
									</div>
								</li>
								<li>
									<CheckCircle2 size={16} aria-hidden="true" className="lp-task-ok" />
									<div>
										<strong>{t("landingPage.spaces.items.tasks.row3Title")}</strong>
										<span>{t("landingPage.spaces.items.tasks.row3Meta")}</span>
									</div>
								</li>
							</ul>
						)}
					</div>
				</div>
			</div>
		</section>
	);
}
