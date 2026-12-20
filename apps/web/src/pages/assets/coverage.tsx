import type { MemoryCoverage } from "@yonder/api-client";
import { ChevronDown } from "lucide-react";
import { useState } from "react";

const labels = {
	photo: "照片",
	screenshot: "截图",
	video: "视频",
	audio: "录音",
	doc: "文稿",
	other: "其他",
	note: "笔记",
	chat: "对话",
};
type Kind = keyof typeof labels;
type Month = { count: number; kinds: Map<Kind, number>; indexes: string[] };
export function summarize(data: MemoryCoverage) {
	const kinds = new Map<Kind, number>(),
		months = new Map<string, Month>(),
		devices = new Map<string, { count: number; years: Set<string> }>();
	function getMonth(key: string): Month {
		const current = months.get(key) ?? { count: 0, kinds: new Map(), indexes: [] };
		months.set(key, current);
		return current;
	}
	let total = 0,
		undated = 0;
	for (const entry of [...data.months, ...data.undated]) {
		const { count, kind, deviceId } = entry;
		total += count;
		kinds.set(kind, (kinds.get(kind) || 0) + count);
		const date = "month" in entry && typeof entry.month === "string" ? entry.month : null;
		if (date) {
			const slot = getMonth(date);
			slot.count += count;
			slot.kinds.set(kind, (slot.kinds.get(kind) || 0) + count);
		} else undated += count;
		if (deviceId) {
			const device = devices.get(deviceId) ?? { count: 0, years: new Set<string>() };
			device.count += count;
			if (date) device.years.add(date.slice(0, 4));
			devices.set(deviceId, device);
		}
	}
	for (const { month, source, note } of data.photoMonths) {
		if (source) getMonth(month).indexes.push("相册索引");
		if (note) getMonth(month).indexes.push("相册月记");
	}
	for (const month of data.calendarMonths) getMonth(month).indexes.push("日历索引");
	return { total, kinds, months, devices, undated };
}
export type Distribution = ReturnType<typeof summarize>;
const details = (kinds: Month["kinds"]) =>
	[...kinds].map(([kind, count]) => `${labels[kind]} ${count.toLocaleString()}`).join(" · ");
export function Heatmap({ stats, year }: { stats: Distribution; year: number }) {
	const [key, setKey] = useState("");
	const [all, setAll] = useState(false);
	const [kind, setKind] = useState<Kind>();
	const years = [...new Set([...stats.months.keys()].map((k) => Number(k.slice(0, 4))))].sort((a, b) => a - b);
	const yearsInView = years.filter((n) => n >= year - 9 && n <= year);
	const active = stats.months.get(key);
	const value = (m: Month) => (kind ? (m.kinds.get(kind) ?? 0) : m.count);
	const peak = Math.max(1, ...[...stats.months.values()].map(value));
	const toggle = yearsInView.length < years.length;
	const visible = all || !yearsInView.length ? years : yearsInView;
	return (
		<div className="asset-chart">
			<div className="asset-row">
				<strong>{stats.total ? `已收录 ${stats.total.toLocaleString()} 条` : "已有月度索引"}</strong>
				{stats.kinds.size > 1 && (
					<label>
						<select
							value={kind ?? ""}
							aria-label="按来源查看"
							onChange={(e) => {
								setKind((e.target.value as Kind) || undefined);
								setKey("");
							}}
						>
							<option value="">全部来源</option>
							{[...stats.kinds].map(([k, count]) => (
								<option key={k} value={k}>
									{labels[k]} · {count}
								</option>
							))}
						</select>
						<ChevronDown aria-hidden size={14} />
					</label>
				)}
			</div>
			{visible.length > 0 && (
				<div className="asset-grid">
					<span />
					<span>1</span>
					{[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((month) => (
						<span key={month}>{month}</span>
					))}
					{visible.map((n) => (
						<div className="asset-year" key={n}>
							<span>{n}</span>
							{Array.from({ length: 12 }, (_, i) => {
								const date = `${n}-${String(i + 1).padStart(2, "0")}`;
								const month = stats.months.get(date);
								const count = month ? value(month) : 0;
								const indexes = !kind && month?.indexes.length ? month.indexes : [];
								const label = [`${date} · ${count} 条`, ...indexes].join(" · ");
								return (
									<button
										type="button"
										key={date}
										disabled={!count && !indexes.length}
										title={label}
										aria-label={label}
										aria-pressed={date === key}
										data-index={indexes.length > 0}
										onClick={() => setKey(key === date ? "" : date)}
									>
										<span style={{ opacity: count ? 0.18 + (0.82 * Math.log1p(count)) / Math.log1p(peak) : 0 }} />
									</button>
								);
							})}
						</div>
					))}
				</div>
			)}
			{active ? (
				<p aria-live="polite">
					{key}　{[details(active.kinds), ...active.indexes].filter(Boolean).join(" · ")}
				</p>
			) : (
				<p>{details(stats.kinds)}</p>
			)}
			{([...stats.months.values()].some((m) => m.indexes.length) || stats.undated > 0) && (
				<small>
					{stats.undated > 0 ? `${stats.undated} 条无日期，已计入总数。` : ""}
					{[...stats.months.values()].some((m) => m.indexes.length) && "圆点表示有月度索引或月记，不计入条数。"}
				</small>
			)}
			{toggle && yearsInView.length > 0 && (
				<button
					type="button"
					className="asset-link"
					onClick={() => {
						setAll(!all);
						setKey("");
					}}
				>
					{all ? "只看近十年" : "显示全部年份"}
				</button>
			)}
		</div>
	);
}
