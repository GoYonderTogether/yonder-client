import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";

export type Year = {
	year: string;
	total: number;
	active: number;
	peak: number;
};

type Row = {
	month: string;
	screenshots?: number;
	photos: number;
	videos: number;
};

type YearSummary = {
	year: Year;
	monthCount: number;
	shots: number | null;
	other: number | null;
};

type Reversal = {
	prev: YearSummary;
	curr: YearSummary;
	diffTotal: number;
	diffExcl: number;
};

function isValidShotRow(row: Row): row is Row & { screenshots: number } {
	return (
		typeof row.screenshots === "number" &&
		Number.isFinite(row.screenshots) &&
		row.screenshots >= 0 &&
		row.screenshots <= row.photos
	);
}

function summarizeYear(year: Year, months: Row[]): YearSummary {
	const yearMonths = new Set<string>();
	let allValid = true;
	let shotsSum = 0;

	for (const row of months) {
		if (row.month.slice(0, 4) !== year.year) continue;
		yearMonths.add(row.month);
		if (!isValidShotRow(row)) {
			allValid = false;
		} else {
			shotsSum += row.screenshots;
		}
	}

	const monthCount = yearMonths.size;
	const hasShots = monthCount > 0 && allValid && shotsSum <= year.total;

	return {
		year,
		monthCount,
		shots: hasShots ? shotsSum : null,
		other: hasShots ? year.total - shotsSum : null,
	};
}

function sortSummaries(years: Year[], months: Row[]): YearSummary[] {
	return [...years].sort((a, b) => Number(a.year) - Number(b.year)).map((year) => summarizeYear(year, months));
}

function findReversal(summaries: YearSummary[]): Reversal | null {
	if (summaries.length < 2) return null;
	const prev = summaries[summaries.length - 2];
	const curr = summaries[summaries.length - 1];
	if (!prev || !curr) return null;

	const prevNum = Number(prev.year.year);
	const currNum = Number(curr.year.year);
	if (!Number.isInteger(prevNum) || !Number.isInteger(currNum)) return null;
	if (currNum - prevNum !== 1) return null;
	if (prev.monthCount !== 12 || curr.monthCount !== 12) return null;
	if (prev.shots === null || curr.shots === null) return null;
	if (prev.other === null || curr.other === null) return null;

	const diffTotal = curr.year.total - prev.year.total;
	const diffExcl = prev.other - curr.other;
	if (diffTotal <= 0 || diffExcl <= 0) return null;

	return { prev, curr, diffTotal, diffExcl };
}

function formatNum(value: number, zh: boolean): string {
	return value.toLocaleString(zh ? "zh-CN" : "en-US");
}

export function yearContrast(years: Year[], months: Row[], zh: boolean): { headline: string; detail: string } | null {
	const reversal = findReversal(sortSummaries(years, months));
	if (!reversal) return null;

	const totalText = formatNum(reversal.diffTotal, zh);
	const exclText = formatNum(reversal.diffExcl, zh);

	if (zh) {
		return {
			headline: "相册里多出来的，主要是截图",
			detail: `${reversal.curr.year.year} 比 ${reversal.prev.year.year} 多了 ${totalText} 项，扣除截图反而少了 ${exclText} 项。`,
		};
	}

	return {
		headline: "Most of the growth came from screenshots",
		detail: `${reversal.curr.year.year} added ${totalText} items over ${reversal.prev.year.year}, yet excluding screenshots it dropped by ${exclText}.`,
	};
}

export function YearBreakdown({ years, months, zh }: { years: Year[]; months: Row[]; zh: boolean }) {
	const { t } = useTranslation();
	const [mode, setMode] = useState<"all" | "other">("all");

	if (years.length === 0) return null;

	const summaries = sortSummaries(years, months);
	const reversal = findReversal(summaries);
	const canToggle = summaries.every((item) => item.shots !== null && item.other !== null);
	const activeMode = canToggle ? mode : "all";
	const maxScale = Math.max(1, ...summaries.map((item) => item.year.total));
	const unit = zh ? "项" : "items";

	return (
		<section className="rs-years" aria-label={zh ? "年度数量对比" : "Yearly breakdown"}>
			{reversal ? (
				<p className="rs-years-contrast">
					<Trans
						t={t}
						i18nKey="chat.photoArchive.yearComparison"
						tOptions={{ lng: zh ? "zh-CN" : "en" }}
						components={{ strong: <strong /> }}
						values={{
							current: reversal.curr.year.year,
							previous: reversal.prev.year.year,
							total: formatNum(reversal.diffTotal, zh),
							excluded: formatNum(reversal.diffExcl, zh),
						}}
					/>
				</p>
			) : null}

			{canToggle ? (
				<div className="rs-years-toolbar">
					<fieldset className="rs-years-toggle" aria-label={zh ? "统计口径切换" : "View mode"}>
						<button
							type="button"
							className={activeMode === "all" ? "rs-years-btn is-active" : "rs-years-btn"}
							aria-pressed={activeMode === "all"}
							onClick={() => setMode("all")}
						>
							{zh ? "全部记录" : "All items"}
						</button>
						<button
							type="button"
							className={activeMode === "other" ? "rs-years-btn is-active" : "rs-years-btn"}
							aria-pressed={activeMode === "other"}
							onClick={() => setMode("other")}
						>
							{zh ? "不含截图" : "Without screenshots"}
						</button>
					</fieldset>

					<div
						className="rs-years-legend"
						style={{ visibility: activeMode === "all" ? "visible" : "hidden" }}
						aria-hidden="true"
					>
						<span className="rs-years-legend-item">
							<span className="rs-years-swatch rs-years-swatch-other" />
							{zh ? "其他内容" : "Other items"}
						</span>
						<span className="rs-years-legend-item">
							<span className="rs-years-swatch rs-years-swatch-shots" />
							{zh ? "截图" : "Screenshots"}
						</span>
					</div>
				</div>
			) : null}

			<div className="rs-years-list">
				{summaries.map((item) => {
					const shots = item.shots;
					const other = item.other;
					const hasSplit = shots !== null && other !== null;
					const displayTotal = activeMode === "other" && hasSplit ? other : item.year.total;
					const otherValue = hasSplit ? other : item.year.total;
					const shotsValue = activeMode === "all" && hasSplit ? shots : 0;
					const otherPct = (otherValue / maxScale) * 100;
					const shotsPct = (shotsValue / maxScale) * 100;
					const partialMonths = item.monthCount > 0 && item.monthCount < 12;

					return (
						<div className="rs-years-row" key={item.year.year}>
							<div className="rs-years-meta">
								<div className="rs-years-label">
									<span className="rs-years-year">{item.year.year}</span>
									{partialMonths ? (
										<span className="rs-years-months">{zh ? `${item.monthCount} 个月` : `${item.monthCount} mo`}</span>
									) : null}
								</div>
								<span className="rs-years-total">
									{formatNum(displayTotal, zh)} {unit}
								</span>
							</div>

							<div className="rs-years-track" aria-hidden="true">
								<div className="rs-years-bar">
									<span className="rs-years-seg rs-years-seg-other" style={{ width: `${otherPct}%` }} />
									{hasSplit ? (
										<span className="rs-years-seg rs-years-seg-shots" style={{ width: `${shotsPct}%` }} />
									) : null}
								</div>
							</div>

							{hasSplit ? (
								<div className="rs-years-split" style={{ visibility: activeMode === "all" ? "visible" : "hidden" }}>
									<span>
										{zh ? "截图" : "Screenshots"} {formatNum(shots, zh)}
									</span>
									<span>
										{zh ? "其他" : "Other"} {formatNum(other, zh)}
									</span>
								</div>
							) : null}
						</div>
					);
				})}
			</div>

			<p className="rs-years-footnote">
				{zh
					? "按图库中的拍摄日期和截图标记统计。未标记的截图也会计入其他内容。"
					: "Based on capture dates and screenshot flags in the library. Unflagged screenshots are counted as other items."}
			</p>
		</section>
	);
}
