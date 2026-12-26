import { InteractionCard } from "@yonder/chat-presentation";
import type { AgentCard } from "@yonder/protocol";
import { ConnectorArtwork } from "@yonder/ui-components";
import { Overlay } from "@yonder/ui-shell";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RecapChapters, RecapFront } from "./photo-recap-insights.tsx";
import "./photo-recap-insights.css";
import { YearCover } from "./photo-recap-cover.tsx";
import { YearBreakdown, yearContrast } from "./photo-recap-years.tsx";
import "./photo-recap-message.css";
import { recapEvidence } from "./photo-recap-evidence.ts";

type Body = Extract<NonNullable<AgentCard["body"]>, { type: "photo_recap" }>;
type RecapSection = "years" | "same_month" | "videos";

const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function parseMonth(month: string): { year: string; monthNum: number } {
	const parts = month.split("-");
	const year = parts[0] ?? month;
	const rawMonth = Number.parseInt(parts[1] ?? "", 10);
	const monthNum = Number.isFinite(rawMonth) && rawMonth >= 1 && rawMonth <= 12 ? rawMonth : 1;
	return { year, monthNum };
}

function formatMonthLabel(month: string, isZh: boolean): string {
	const { year, monthNum } = parseMonth(month);
	if (isZh) {
		return `${year} 年 ${monthNum} 月`;
	}
	const label = EN_MONTHS[monthNum - 1] ?? String(monthNum);
	return `${label} ${year}`;
}

function formatRangeDot(month: string): string {
	return month.replace("-", ".");
}

export function PhotoRecapMessage({ body }: { body: Body }) {
	const { t, i18n } = useTranslation();
	const [open, setOpen] = useState(false);
	const isZh = (i18n.language ?? "").toLowerCase().startsWith("zh");

	const { years, sameMonth, videos } = recapEvidence(body.months);
	const contrast = yearContrast(years, body.months, isZh);

	const insights = body.insights;
	if (insights?.length) {
		const atlas = {
			insights,
			zh: isZh,
			hours: body.hours,
			total: body.months.reduce((sum, m) => sum + m.photos + m.videos, 0),
			span: Number(body.months.at(-1)?.month.slice(0, 4)) - Number(body.months[0]?.month.slice(0, 4)) + 1,
		};
		return (
			<>
				<InteractionCard
					as="div"
					className="recap-cover recap-collection"
					title={null}
					aria-haspopup="dialog"
					onOpen={() => setOpen(true)}
				>
					<RecapFront {...atlas} />
				</InteractionCard>
				<Overlay
					mode="mobile"
					mobilePresentation="page"
					open={open}
					onClose={() => setOpen(false)}
					title={isZh ? "相册回顾" : "Photo recap"}
					closeLabel={t("app.close")}
					mobileBackLabel={t("app.back")}
				>
					<article className="recap-story">
						<RecapChapters {...atlas} />
						{insights.some((i) => i.kind === "change") && contrast ? (
							<details className="atlas-extra">
								<summary>{isZh ? "按年对比 · 含截图与不含截图" : "Yearly comparison"}</summary>
								<YearBreakdown years={years} months={body.months} zh={isZh} />
							</details>
						) : null}
					</article>
				</Overlay>
			</>
		);
	}
	const rawSections = body.sections;
	if (!rawSections || rawSections.length === 0 || body.months.length === 0) {
		return null;
	}

	const seen = new Set<RecapSection>();
	const activeSections: RecapSection[] = [];

	for (const section of rawSections) {
		if (section === "favorites" || seen.has(section)) {
			continue;
		}
		if (section === "years" && years.length > 0) {
			seen.add(section);
			activeSections.push(section);
		} else if (section === "same_month" && sameMonth.length > 0) {
			seen.add(section);
			activeSections.push(section);
		} else if (section === "videos" && videos.length > 0) {
			seen.add(section);
			activeSections.push(section);
		}
	}

	const firstSection = activeSections[0];
	if (!firstSection) {
		return null;
	}

	const firstMonthRow = body.months[0];
	const lastMonthRow = body.months[body.months.length - 1];
	const rangeText =
		firstMonthRow && lastMonthRow
			? `${isZh ? "Apple 相册" : "Apple Photos"} · ${formatRangeDot(firstMonthRow.month)} — ${formatRangeDot(lastMonthRow.month)}`
			: "";

	const sameMonthNum = sameMonth[0] ? parseMonth(sameMonth[0].month).monthNum : 1;
	const sameMonthEn = EN_MONTHS[sameMonthNum - 1] ?? String(sameMonthNum);

	const getSectionTitle = (section: RecapSection): string => {
		if (section === "years") {
			return contrast?.headline ?? (isZh ? "这些年的记录" : "Records over the years");
		}
		if (section === "same_month") {
			return isZh ? `历年的 ${sameMonthNum} 月` : `${sameMonthEn} across the years`;
		}
		return isZh ? "视频回顾" : "Video recap";
	};

	const getLeadDetail = (section: RecapSection): string => {
		if (section === "years") {
			if (contrast) return contrast.detail;
			const topYear = years.reduce<(typeof years)[number] | undefined>(
				(best, item) => (!best || item.total > best.total ? item : best),
				undefined,
			);
			if (!topYear) {
				return "";
			}
			return isZh
				? `${topYear.year} 年记录最多，共 ${topYear.total} 项`
				: `${topYear.year} had the most records, ${topYear.total} items`;
		}
		if (section === "same_month") {
			return isZh
				? `翻看 ${sameMonth.length} 年里的同一个月`
				: `Revisit the same month across ${sameMonth.length} years`;
		}
		const topVideo = videos[0];
		if (!topVideo) {
			return "";
		}
		return isZh
			? `${formatMonthLabel(topVideo.month, true)} 视频最多，共 ${topVideo.videos} 段`
			: `${formatMonthLabel(topVideo.month, false)} had the most videos, ${topVideo.videos} videos`;
	};

	const coverTitle =
		activeSections.length === 1 ? getSectionTitle(firstSection) : isZh ? "你的相册回顾" : "Your photo recap";

	const split = activeSections.length === 1 && firstSection === "years" && contrast !== null;
	const coverDetail = getLeadDetail(firstSection);
	const storyTitle = getSectionTitle(firstSection);
	const overlayTitle = isZh ? "相册回顾" : "Photo recap";

	return (
		<>
			<InteractionCard
				as="div"
				className={split ? "recap-cover recap-split" : "recap-cover"}
				aria-haspopup="dialog"
				glyph={split ? null : <ConnectorArtwork id="apple-photos" brand="apple-photos" size={34} />}
				title={split ? (isZh ? "把截图单独看" : "Separating screenshots") : coverTitle}
				detail={split ? null : coverDetail}
				marker={<ChevronRight size={16} />}
				onOpen={() => setOpen(true)}
			>
				{split ? <YearCover years={years} months={body.months} zh={isZh} /> : null}
			</InteractionCard>
			<Overlay
				mode="mobile"
				mobilePresentation="page"
				open={open}
				onClose={() => setOpen(false)}
				title={overlayTitle}
				closeLabel={t("app.close")}
				mobileBackLabel={t("app.back")}
			>
				<article className="recap-story">
					{rangeText ? <p className="rs-range">{rangeText}</p> : null}
					<h1>{storyTitle}</h1>
					{activeSections.map((section, index) => (
						<section className="rs-chapter" key={section}>
							{index > 0 ? <h2>{getSectionTitle(section)}</h2> : null}
							{section === "years" ? <YearBreakdown years={years} months={body.months} zh={isZh} /> : null}
							{section === "same_month"
								? sameMonth.map((row) => (
										<p className="rs-line" key={row.month}>
											<strong>{formatMonthLabel(row.month, isZh)}</strong>
											<span>
												{isZh
													? `${row.photos} 张照片 · ${row.videos} 段视频`
													: `${row.photos} photos · ${row.videos} videos`}
											</span>
										</p>
									))
								: null}
							{section === "videos"
								? videos.map((row) => (
										<p className="rs-line" key={row.month}>
											<strong>{formatMonthLabel(row.month, isZh)}</strong>
											<span>{isZh ? `${row.videos} 段视频` : `${row.videos} videos`}</span>
										</p>
									))
								: null}
						</section>
					))}
				</article>
			</Overlay>
		</>
	);
}
