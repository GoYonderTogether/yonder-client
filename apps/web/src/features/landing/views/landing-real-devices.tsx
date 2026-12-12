import {
	AttachmentTile,
	ComposerFrame,
	ComposerLayout,
	MessageAttachmentsFrame,
	MessageBubble,
	MessageRun,
	SystemNotice,
} from "@yonder/chat-presentation";
import { Avatar, Badge, BrandIcon, cn, FileGlyph, ListGroup, ListRow, Segmented } from "@yonder/ui-components";
import {
	LiquidLensBar,
	type LiquidLensItem,
	MOBILE_TABS,
	Rail,
	TAB_ICONS,
	type TabId,
	workspaceCardInset,
	workspaceCardSurface,
} from "@yonder/ui-shell";
import { ArrowUp, Mic, Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type Sky, SkyIcon, SkyMark } from "../../../pages/memory/timeline/timeline-sky.tsx";

const SCENARIOS = [
	{ key: "think", brands: ["apple-notes", "wechat"] },
	{ key: "gift", brands: ["wechat", "apple-photos"] },
	{ key: "follow", brands: ["wechat", "apple-voice-memos", "apple-photos"] },
] as const;

type ScenarioKey = (typeof SCENARIOS)[number]["key"];
type CompareMode = "yonder" | "plain";

interface IdeaItem {
	title: string;
	meta: string;
}

interface TimelineEntry {
	sky: Sky;
	time: string;
	title: string;
	summary: string;
	trace: string;
}

/**
 * 1:1 authentic Yonder desktop window (defaulting to real Timeline view) + foreground iPhone frame
 * (defaulting to real AI chat with draggable LiquidLensBar), mounted directly from `@yonder/ui-shell`,
 * `@yonder/chat-presentation`, `@yonder/ui-components`, and `TimelineSky`.
 */
export function LandingRealDevices() {
	const { t } = useTranslation();
	const [desktopTab, setDesktopTab] = useState<TabId>("memory");
	const [mobileTab, setMobileTab] = useState<(typeof MOBILE_TABS)[number]>("ai");
	const [scenario, setScenario] = useState<ScenarioKey>("follow");
	const [mode, setMode] = useState<CompareMode>("yonder");

	const activeScenario = SCENARIOS.find((item) => item.key === scenario) ?? SCENARIOS[0];
	const sources = t(`landingPage.hero.scenarios.${scenario}.withSources`, { returnObjects: true }) as string[];
	const ideas = t("landingPage.hero.ideasItems", { returnObjects: true }) as IdeaItem[];
	const timelineEntries = t("landingPage.hero.timelineEntries", { returnObjects: true }) as TimelineEntry[];

	const railLabels: Record<TabId, string> = {
		ai: t("landingPage.rail.ai"),
		memory: t("landingPage.rail.memory"),
		ideas: t("landingPage.rail.ideas"),
		tasks: t("landingPage.rail.tasks"),
	};

	const mobileLensItems: LiquidLensItem[] = MOBILE_TABS.map((tab) => {
		const Icon = TAB_ICONS[tab];
		return {
			id: tab,
			label: railLabels[tab],
			selected: tab === mobileTab,
			onSelect: () => setMobileTab(tab),
			render: (layer) => (
				<span
					data-liquid-layer={layer}
					className={cn(
						"flex flex-col items-center justify-center gap-[var(--spacing-hair)]",
						"text-[length:var(--text-tab)] font-medium leading-[var(--text-tab--line-height)]",
						layer === "lens" ? "text-[var(--color-text-primary)]" : "text-[var(--color-text-tertiary)]",
					)}
				>
					<Icon className="icon-scaled" size={20} selected={layer === "lens"} />
					<span className="max-w-full truncate px-[var(--spacing-1)]">{railLabels[tab]}</span>
				</span>
			),
		};
	});

	return (
		<section className="lp-devices" aria-label={t("landingPage.hero.compareLabel")}>
			{/* 1:1 Real Yonder macOS Desktop Shell */}
			<div className="lp-desktop-window">
				<div className="lp-desktop-titlebar">
					<div className="lp-traffic-lights" aria-hidden="true">
						<span className="lp-light-close" />
						<span className="lp-light-min" />
						<span className="lp-light-max" />
					</div>

					<div className="lp-scenario-bar" role="tablist" aria-label={t("landingPage.hero.compareLabel")}>
						<button
							type="button"
							role="tab"
							aria-selected={desktopTab === "memory"}
							className="lp-scenario-tab"
							data-active={desktopTab === "memory" || undefined}
							onClick={() => setDesktopTab("memory")}
						>
							{t("landingPage.hero.timelineHeading")}
						</button>
						{SCENARIOS.map(({ key }) => {
							const active = key === scenario && desktopTab === "ai";
							return (
								<button
									key={key}
									type="button"
									role="tab"
									aria-selected={active}
									className="lp-scenario-tab"
									data-active={active || undefined}
									onClick={() => {
										setDesktopTab("ai");
										setScenario(key);
										setMode("yonder");
									}}
								>
									{t(`landingPage.hero.scenarios.${key}.tab`)}
								</button>
							);
						})}
					</div>

					<Segmented
						value={mode}
						onChange={(next) => {
							setDesktopTab("ai");
							setMode(next as CompareMode);
						}}
						aria-label={t("landingPage.hero.compareLabel")}
						raised
						options={[
							{ value: "yonder", label: t("landingPage.hero.modeYonder") },
							{ value: "plain", label: t("landingPage.hero.modePlain") },
						]}
					/>
				</div>

				{/* Actual Yonder `.yonder-chrome` + real `<Rail />` + real `workspaceCardSurface` */}
				<div className="yonder-chrome lp-real-desktop-shell flex w-full">
					<div className="lp-real-rail-wrap shrink-0">
						<Rail
							current={desktopTab}
							onSelect={setDesktopTab}
							labels={railLabels}
							ariaLabel={t("landingPage.hero.compareLabel")}
							renderAvatar={(size) => <Avatar name="Y" size={size} />}
							onOpenMe={() => setDesktopTab("memory")}
							meOpen={false}
							meLabel={t("landingPage.rail.me")}
							settingsLabel={t("landingPage.rail.settings")}
							titlebarInset={false}
							unread={{ tasks: { count: 1, label: "1" } }}
						/>
					</div>

					<div className={cn("flex min-h-0 min-w-0 flex-1", workspaceCardInset)}>
						<div className={cn("flex min-h-0 flex-1 flex-col", workspaceCardSurface)}>
							{desktopTab === "memory" && (
								<div className="lp-real-timeline" key="desktop-memory">
									<header className="lp-timeline-head">
										<div>
											<strong>{t("landingPage.hero.timelineHeading")}</strong>
											<span>{t("landingPage.hero.timelineSub")}</span>
										</div>
										<div className="lp-chat-brand-row" aria-hidden="true">
											<BrandIcon name="apple-photos" size={18} />
											<BrandIcon name="apple-voice-memos" size={18} />
											<BrandIcon name="wechat" size={18} />
											<BrandIcon name="apple-notes" size={18} />
										</div>
									</header>

									<ol className="lp-timeline-list">
										{Array.isArray(timelineEntries) &&
											timelineEntries.map((entry) => (
												<li key={entry.time} className={`lp-timeline-item lp-timeline-sky-${entry.sky}`}>
													<span className="lp-timeline-node" aria-hidden="true">
														<SkyIcon sky={entry.sky} size={13} />
													</span>
													<div className="lp-timeline-card">
														<SkyMark sky={entry.sky} />
														<div className="lp-timeline-meta">
															<time>{entry.time}</time>
															<span className="lp-timeline-trace">{entry.trace}</span>
														</div>
														<strong>{entry.title}</strong>
														<p>{entry.summary}</p>
													</div>
												</li>
											))}
									</ol>
								</div>
							)}

							{desktopTab === "ai" && (
								<>
									<header className="lp-chat-header">
										<div className="lp-chat-identity">
											<Avatar name="Yonder" kind="bot" face={1} size={32} />
											<div>
												<strong>{t("landingPage.hero.assistantName")}</strong>
												<span>{t("landingPage.hero.assistantStatus")}</span>
											</div>
										</div>
										<div className="lp-chat-brand-row" aria-hidden="true">
											{activeScenario.brands.map((brand) => (
												<BrandIcon key={brand} name={brand} size={18} />
											))}
										</div>
									</header>

									<div className="lp-chat-body" key={`${scenario}-${mode}`}>
										<SystemNotice as="div">{t(`landingPage.hero.scenarios.${scenario}.time`)}</SystemNotice>

										<MessageRun as="div" self senderId="owner">
											<MessageBubble as="div" self>
												<div className="message-content">{t(`landingPage.hero.scenarios.${scenario}.prompt`)}</div>
											</MessageBubble>
										</MessageRun>

										{mode === "yonder" ? (
											<MessageRun
												as="div"
												self={false}
												senderId="yonder"
												avatar={<Avatar name="Yonder" kind="bot" face={1} size={32} />}
											>
												<MessageBubble as="div" self={false}>
													<div className="message-content">
														<p>{t(`landingPage.hero.scenarios.${scenario}.withReply`)}</p>
													</div>
													{Array.isArray(sources) && sources.length > 0 && (
														<div className="lp-msg-sources">
															<span className="lp-msg-sources-label">
																<Sparkles size={12} aria-hidden="true" />
																{t("landingPage.hero.sourcesLabel")}
															</span>
															<ul>
																{sources.map((source) => (
																	<li key={source}>{source}</li>
																))}
															</ul>
														</div>
													)}
												</MessageBubble>

												{scenario === "follow" && (
													<MessageAttachmentsFrame as="div" self={false}>
														<AttachmentTile as="div" id="demo-bp-pdf">
															<div className="message-attachment-open message-attachment-file">
																<div className="message-attachment-caption">
																	<strong className="message-attachment-name">
																		{t("landingPage.hero.docAttachment")}
																	</strong>
																	<small>{t("landingPage.hero.docMeta")}</small>
																</div>
																<div className="message-attachment-icon">
																	<FileGlyph type="pdf" size={24} />
																</div>
															</div>
														</AttachmentTile>
													</MessageAttachmentsFrame>
												)}
											</MessageRun>
										) : (
											<>
												<MessageRun as="div" self={false} senderId="plain" avatar={<Avatar name="AI" size={32} />}>
													<MessageBubble as="div" self={false}>
														<div className="message-content">
															{t(`landingPage.hero.scenarios.${scenario}.withoutReply`)}
														</div>
													</MessageBubble>
												</MessageRun>
												<SystemNotice as="div" tone="action">
													{t(`landingPage.hero.scenarios.${scenario}.withoutNote`)}
												</SystemNotice>
											</>
										)}
									</div>

									{/* Real @yonder/chat-presentation ComposerFrame */}
									<div className="lp-real-composer-wrap" aria-hidden="true">
										<ComposerFrame as="div">
											<ComposerLayout as="div" expanded={false}>
												<span className="composer-add composer-tool">
													<Plus size={18} />
												</span>
												<div className="composer-editor composer-text-style lp-composer-placeholder">
													{t("landingPage.hero.composerHint")}
												</div>
												<span className="composer-tool">
													<Mic size={18} />
												</span>
												<span className="composer-send lp-chat-send">
													<ArrowUp size={15} />
												</span>
											</ComposerLayout>
										</ComposerFrame>
									</div>
								</>
							)}

							{desktopTab === "ideas" && (
								<div className="lp-real-subview" key="desktop-ideas">
									<header className="lp-subview-head">
										<strong>{t("landingPage.hero.ideasHeading")}</strong>
										<span>{t("landingPage.hero.ideasSub")}</span>
									</header>
									<ListGroup>
										{Array.isArray(ideas) &&
											ideas.map((item) => <ListRow key={item.title} title={item.title} subtitle={item.meta} />)}
									</ListGroup>
								</div>
							)}

							{desktopTab === "tasks" && (
								<div className="lp-real-subview" key="desktop-tasks">
									<header className="lp-subview-head">
										<strong>{t("landingPage.spaces.streamTitle")}</strong>
										<span>{t("landingPage.spaces.streamSub")}</span>
									</header>
									<ListGroup>
										<ListRow
											leading={<FileGlyph type="pdf" size={22} />}
											title={t("landingPage.spaces.rows.deck.title")}
											subtitle={t("landingPage.spaces.rows.deck.meta")}
											trailing={<Badge tone="accent">{t("landingPage.spaces.rows.deck.status")}</Badge>}
										/>
										<ListRow
											leading={<FileGlyph type="text" size={22} />}
											title={t("landingPage.spaces.rows.reminder.title")}
											subtitle={t("landingPage.spaces.rows.reminder.meta")}
											trailing={<Badge>{t("landingPage.spaces.rows.reminder.status")}</Badge>}
										/>
										<ListRow
											leading={<FileGlyph type="word" size={22} />}
											title={t("landingPage.spaces.rows.recap.title")}
											subtitle={t("landingPage.spaces.rows.recap.meta")}
											trailing={<Badge>{t("landingPage.spaces.rows.recap.status")}</Badge>}
										/>
									</ListGroup>
								</div>
							)}
						</div>
					</div>
				</div>
			</div>

			{/* 1:1 Real Yonder iPhone App Frame with Real Draggable LiquidLensBar */}
			<aside className="lp-phone-frame" aria-label={t("landingPage.hero.compareLabel")}>
				<div className="lp-phone-island" aria-hidden="true" />
				<div className="lp-phone-screen">
					<div className="lp-phone-statusbar" aria-hidden="true">
						<span>9:41</span>
						<span>5G</span>
					</div>

					<div className="lp-phone-viewport">
						{mobileTab === "memory" && (
							<div className="lp-phone-pane" key="m-memory">
								<div className="lp-phone-sky">
									<SkyMark sky="dusk" />
									<span className="lp-phone-sky-chip">
										<SkyIcon sky="dusk" size={12} />
										{t("landingPage.hero.phoneSkyLabel")}
									</span>
									<strong>{t("landingPage.hero.phoneTitle")}</strong>
								</div>
								<div className="lp-phone-content">
									<p className="lp-phone-card-text">{t("landingPage.hero.phoneBody")}</p>
									<div className="lp-phone-audio">
										<span className="lp-phone-audio-icon">
											<Mic size={13} />
										</span>
										<div>
											<strong>{t("landingPage.hero.phoneAudioTitle")}</strong>
											<span>{t("landingPage.hero.phoneAudioDuration")}</span>
										</div>
									</div>
									<div className="lp-phone-brands" aria-hidden="true">
										<BrandIcon name="wechat" size={18} />
										<BrandIcon name="apple-photos" size={18} />
										<BrandIcon name="apple-voice-memos" size={18} />
										<BrandIcon name="apple-notes" size={18} />
									</div>
								</div>
							</div>
						)}

						{mobileTab === "ai" && (
							<div className="lp-phone-pane lp-phone-chat" key="m-ai">
								<div className="lp-phone-chat-head">
									<Avatar name="Yonder" kind="bot" face={1} size={24} />
									<strong>{t("landingPage.hero.assistantName")}</strong>
								</div>
								<div className="lp-phone-chat-list">
									<MessageRun as="div" self senderId="m-owner">
										<MessageBubble as="div" self>
											<div className="message-content lp-phone-msg-text">
												{t(`landingPage.hero.scenarios.${scenario}.prompt`)}
											</div>
										</MessageBubble>
									</MessageRun>
									<MessageRun as="div" self={false} senderId="m-yonder">
										<MessageBubble as="div" self={false}>
											<div className="message-content lp-phone-msg-text">
												{t(`landingPage.hero.scenarios.${scenario}.withReply`)}
											</div>
										</MessageBubble>
									</MessageRun>
								</div>
							</div>
						)}

						{mobileTab === "ideas" && (
							<div className="lp-phone-pane lp-phone-ideas" key="m-ideas">
								<strong className="lp-phone-ideas-head">{t("landingPage.hero.ideasHeading")}</strong>
								<div className="lp-phone-ideas-list">
									{Array.isArray(ideas) &&
										ideas.slice(0, 2).map((item) => (
											<div key={item.title} className="lp-phone-idea-card">
												<strong>{item.title}</strong>
												<span>{item.meta}</span>
											</div>
										))}
								</div>
							</div>
						)}
					</div>

					{/* Real @yonder/ui-shell LiquidLensBar (clickable & draggable Liquid Glass lens) */}
					<div className="lp-phone-lens-wrap">
						<LiquidLensBar items={mobileLensItems} ariaLabel={t("landingPage.hero.compareLabel")} />
					</div>
				</div>
			</aside>
		</section>
	);
}
