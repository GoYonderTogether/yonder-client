import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MemoirTheme } from "./memoir-data.ts";

interface AxisPoint {
	date: string;
	entry: string;
	index: number;
	position: number;
}
export function dateClusters(points: AxisPoint[], width: number, hitSize = 44) {
	const clusters: AxisPoint[][] = [];
	for (const point of [...points].sort((a, b) => a.position - b.position)) {
		const previous = clusters.at(-1);
		if (previous && (point.position - (previous.at(-1)?.position ?? 0)) * width < hitSize) previous.push(point);
		else clusters.push([point]);
	}
	return clusters;
}

export function dateAxisMonths(from: number, until: number, locale: string) {
	if (!Number.isFinite(from) || !Number.isFinite(until) || from > until) return [];
	const spansYears = new Date(from).getUTCFullYear() !== new Date(until).getUTCFullYear();
	const formatter = new Intl.DateTimeFormat(locale, {
		month: "short",
		...(spansYears ? { year: "numeric" } : {}),
		timeZone: "UTC",
	});
	return [...new Set([from, (from + until) / 2, until].map((stamp) => formatter.format(stamp)))];
}

export function MemoirDateAxis({ theme, onEntry }: { theme: MemoirTheme; onEntry: (id: string) => void }) {
	const { t, i18n } = useTranslation();
	const track = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, hit: 44 });
	const width = size.width;
	const [selected, setSelected] = useState<AxisPoint[] | null>(null);
	const from = Date.parse(theme.period.slice(0, 10));
	const until = Date.parse(theme.period.slice(-10));
	const points = theme.occurrences.map((o, index) => ({
		...o,
		index,
		position: Math.max(0, Math.min(1, (Date.parse(o.date) - from) / Math.max(1, until - from))),
	}));
	useEffect(() => {
		const node = track.current;
		if (!node) return;
		const measure = () => setSize({ width: node.clientWidth, hit: node.clientHeight });
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);
	const label = (point: AxisPoint) =>
		`${point.date.slice(5).replace("-", ".")} · ${t("memory.memoirOccurrence", { n: point.index + 1, count: theme.count })}`;
	return (
		<fieldset className="memoir-date-axis">
			<legend className="sr-only">{t("memory.memoirDates")}</legend>
			<div ref={track} className="memoir-date-track">
				{points.map((point) => (
					<span
						key={point.entry}
						className="memoir-axis-dot"
						style={{ left: `${point.position * 100}%` }}
						aria-hidden
					/>
				))}
				{dateClusters(points, width, size.hit).map((cluster) => {
					const first = cluster[0];
					const last = cluster.at(-1);
					if (!first || !last) return null;
					const span = (last.position - first.position) * width;
					return (
						<button
							type="button"
							className="memoir-date-point"
							key={first.entry}
							style={{ left: `${first.position * 100}%`, width: `calc(${span}px + var(--control-lg))` }}
							aria-label={
								cluster.length === 1
									? label(first)
									: t("memory.memoirDateCluster", { from: first.date, to: last.date, count: cluster.length })
							}
							aria-expanded={cluster.length > 1 ? selected?.[0]?.entry === first.entry : undefined}
							onClick={() =>
								cluster.length === 1
									? onEntry(first.entry)
									: setSelected(selected?.[0]?.entry === first.entry ? null : cluster)
							}
						/>
					);
				})}
			</div>
			<div className="memoir-axis-labels">
				{dateAxisMonths(from, until, i18n.language).map((month) => (
					<span key={month}>{month}</span>
				))}
			</div>
			{selected ? (
				<ol className="memoir-date-list">
					{selected.map((point) => (
						<li key={point.entry}>
							<button type="button" onClick={() => onEntry(point.entry)}>
								{label(point)}
							</button>
						</li>
					))}
				</ol>
			) : null}
		</fieldset>
	);
}
