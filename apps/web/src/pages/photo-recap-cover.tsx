import type { CSSProperties } from "react";

export function YearCover({
	years,
	months,
	zh,
}: {
	years: readonly { year: string; total: number }[];
	months: readonly { month: string; screenshots?: number }[];
	zh: boolean;
}) {
	const shotByYear = new Map<string, number>();
	for (const item of months) {
		const key = item.month.slice(0, 4);
		const value =
			typeof item.screenshots === "number" && Number.isFinite(item.screenshots) ? Math.max(0, item.screenshots) : 0;
		shotByYear.set(key, (shotByYear.get(key) ?? 0) + value);
	}

	const rows = years.slice(-2).map((item) => {
		const total = Number.isFinite(item.total) ? Math.max(0, item.total) : 0;
		const rawShots = shotByYear.get(item.year) ?? 0;
		const screenshots = Math.min(total, rawShots);
		const other = Math.max(0, total - screenshots);
		return { year: item.year, total, screenshots, other };
	});

	const maxTotal = Math.max(1, ...rows.map((row) => row.total));
	const locale = zh ? "zh-CN" : "en-US";
	const formatCount = (value: number) => Math.round(value).toLocaleString(locale);
	const unitFor = (value: number) => (zh ? "项" : value === 1 ? "item" : "items");
	const otherLabel = zh ? "其他内容" : "Other";
	const shotLabel = zh ? "截图" : "Screenshots";

	const summaryText = rows
		.map((row) =>
			zh
				? `${row.year}年共 ${formatCount(row.total)} 项，${otherLabel} ${formatCount(row.other)} 项，${shotLabel} ${formatCount(row.screenshots)} 项`
				: `${row.year}: ${formatCount(row.total)} ${unitFor(row.total)}, ${otherLabel} ${formatCount(row.other)}, ${shotLabel} ${formatCount(row.screenshots)}`,
		)
		.join(zh ? "；" : "; ");

	return (
		<span className="recap-split-chart" role="img" aria-label={summaryText}>
			<span className="recap-split-rows" aria-hidden="true">
				{rows.map((row, index) => {
					const fillWidth = row.total > 0 ? (row.total / maxTotal) * 100 : 0;
					const otherPct = row.total > 0 ? (row.other / row.total) * 100 : 0;
					const shotPct = row.total > 0 ? (row.screenshots / row.total) * 100 : 0;
					const rowStyle = {
						"--recap-split-delay": `${index * 90}ms`,
					} as CSSProperties;

					return (
						<span className="recap-split-row" key={row.year} style={rowStyle}>
							<span className="recap-split-head">
								<span className="recap-split-year">{row.year}</span>
								<span className="recap-split-count">
									{formatCount(row.total)} {unitFor(row.total)}
								</span>
							</span>
							<span className="recap-split-track">
								<span className="recap-split-fill" style={{ width: `${fillWidth}%` }}>
									{row.other > 0 ? (
										<span className="recap-split-seg recap-split-seg-other" style={{ width: `${otherPct}%` }} />
									) : null}
									{row.screenshots > 0 ? (
										<span className="recap-split-seg recap-split-seg-shot" style={{ width: `${shotPct}%` }} />
									) : null}
								</span>
							</span>
						</span>
					);
				})}
			</span>
			<span className="recap-split-legend" aria-hidden="true">
				<span className="recap-split-legend-item">
					<span className="recap-split-dot recap-split-dot-other" />
					<span className="recap-split-legend-text">{otherLabel}</span>
				</span>
				<span className="recap-split-legend-item">
					<span className="recap-split-dot recap-split-dot-shot" />
					<span className="recap-split-legend-text">{shotLabel}</span>
				</span>
			</span>
		</span>
	);
}
