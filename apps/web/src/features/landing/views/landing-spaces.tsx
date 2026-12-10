import { Avatar } from "@yonder/ui-components";
import {
	ArrowUp,
	BookOpen,
	Check,
	CheckCircle2,
	Clock,
	ListChecks,
	MessageCircle,
	Sparkles,
	Users,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

const SPACES = [
	{ key: "ai", Icon: MessageCircle },
	{ key: "memory", Icon: BookOpen },
	{ key: "inspire", Icon: Sparkles },
	{ key: "tasks", Icon: ListChecks },
	{ key: "people", Icon: Users },
] as const;

type SpaceKey = (typeof SPACES)[number]["key"];

/** Interactive five-space workbench preview matching 12-个人上下文中枢的页面和体验.md. */
export function SpacesSection() {
	const { t } = useTranslation();
	const [active, setActive] = useState<SpaceKey>("memory");
	const [adopted, setAdopted] = useState(false);
	const [chatTarget, setChatTarget] = useState<"person" | "bot">("bot");

	return (
		<section id="spaces" className="lp-section" aria-labelledby="lp-spaces-title">
			<div className="lp-container">
				<header className="lp-head">
					<h2 id="lp-spaces-title">{t("landingPage.spaces.title")}</h2>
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

						{active === "memory" && (
							<div className="lp-mock-memory">
								<div className="lp-timeline-item">
									<span className="lp-timeline-rail" aria-hidden="true" />
									<div className="lp-timeline-card">
										<div className="lp-timeline-head">
											<strong>{t("landingPage.spaces.items.memory.cardTitle")}</strong>
											<span>{t("landingPage.spaces.items.memory.cardAction")}</span>
										</div>
										<p>{t("landingPage.spaces.items.memory.cardBody")}</p>
										<div className="lp-timeline-foot">
											<span className="lp-mem-dot lp-mem-dot-photo" />
											<span className="lp-mem-dot lp-mem-dot-voice" />
											<span className="lp-mem-dot lp-mem-dot-chat" />
											<span>{t("landingPage.spaces.items.memory.cardSource")}</span>
										</div>
									</div>
								</div>
							</div>
						)}

						{active === "inspire" && (
							<div className="lp-mock-inspire">
								<div className="lp-spark-row">
									<span className="lp-spark-tag">{t("landingPage.spaces.items.inspire.item1Tag")}</span>
									<p>{t("landingPage.spaces.items.inspire.item1Text")}</p>
								</div>
								<div className="lp-spark-row">
									<span className="lp-spark-tag lp-spark-tag-accent">
										{t("landingPage.spaces.items.inspire.item2Tag")}
									</span>
									<p>{t("landingPage.spaces.items.inspire.item2Text")}</p>
									<button
										type="button"
										className="lp-spark-adopt"
										data-adopted={adopted || undefined}
										onClick={() => setAdopted((value) => !value)}
									>
										{adopted ? <Check size={14} aria-hidden="true" /> : null}
										{t("landingPage.spaces.items.inspire.item2Btn")}
									</button>
								</div>
								<p className="lp-spark-end">{t("landingPage.spaces.items.inspire.endLine")}</p>
							</div>
						)}

						{active === "tasks" && (
							<ul className="lp-mock-tasks">
								<li>
									<CheckCircle2 size={16} aria-hidden="true" className="lp-task-ok" />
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
									<Sparkles size={16} aria-hidden="true" className="lp-task-ask" />
									<div>
										<strong>{t("landingPage.spaces.items.tasks.row3Title")}</strong>
										<span>{t("landingPage.spaces.items.tasks.row3Meta")}</span>
									</div>
								</li>
							</ul>
						)}

						{active === "people" && (
							<div className="lp-mock-people">
								<div className="lp-mock-bar">
									<Avatar
										name={t("landingPage.spaces.items.people.personName")}
										kind={chatTarget === "bot" ? "bot" : "person"}
										face={chatTarget === "bot" ? 2 : undefined}
										color="1"
										size={32}
									/>
									<div>
										<strong>{t("landingPage.spaces.items.people.personName")}</strong>
										<span>
											{t(
												chatTarget === "bot"
													? "landingPage.spaces.items.people.botMode"
													: "landingPage.spaces.items.people.personMode",
											)}
										</span>
									</div>
									<button
										type="button"
										className="lp-people-toggle"
										onClick={() => setChatTarget((value) => (value === "bot" ? "person" : "bot"))}
									>
										{t(
											chatTarget === "bot"
												? "landingPage.spaces.items.people.personMode"
												: "landingPage.spaces.items.people.botMode",
										)}
									</button>
								</div>
								<div className="lp-mock-thread">
									<p className="lp-bubble lp-bubble-in">
										{t(
											chatTarget === "bot"
												? "landingPage.spaces.items.people.botMsg"
												: "landingPage.spaces.items.people.personMsg",
										)}
									</p>
								</div>
							</div>
						)}
					</div>
				</div>
			</div>
		</section>
	);
}
