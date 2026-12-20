import type { MemoryCoverage } from "@yonder/api-client";
import {
	AudioLines,
	CalendarDays,
	Camera,
	ChevronDown,
	File,
	Files,
	Images,
	MessageCircle,
	NotebookPen,
	Scan,
	Video,
} from "lucide-react";
import { useState } from "react";

const categories = {
	chat: ["消息", "条", MessageCircle],
	photo: ["照片", "张", Camera],
	audio: ["录音", "段", AudioLines],
	note: ["笔记", "篇", NotebookPen],
	screenshot: ["截图", "张", Scan],
	video: ["视频", "段", Video],
	doc: ["文稿", "份", Files],
	other: ["其他", "条", File],
} as const;
const indexes = { 相册索引: Images, 相册月记: NotebookPen, 日历索引: CalendarDays };
type Kind = keyof typeof categories;
type Index = keyof typeof indexes;
type Month = { count: number; kinds: Map<Kind, number>; indexes: Index[] };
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

const numbers = Array.from({ length: 12 }, (_, i) => i + 1);

function Total({ stats, kinds, kind: chosen }: { stats: Distribution; kinds: Kind[]; kind: Kind | undefined }) {
	let offset = 0;
	if (!stats.total)
		return (
			<div className="asset-total">
				<span>索引与月记覆盖</span>
				<strong>{stats.months.size} 个月</strong>
			</div>
		);
	const number = stats.total.toLocaleString();
	return (
		<div className="asset-total" role="img" aria-label={`已收录 ${number} 条`}>
			<svg viewBox="0 0 200 200" fill="none" strokeWidth="18" aria-hidden>
				{kinds.map((kind) => {
					const fraction = (100 * (stats.kinds.get(kind) ?? 0)) / stats.total;
					const start = offset;
					offset += fraction;
					return (
						<circle
							opacity={chosen && chosen !== kind ? 0.15 : 1}
							key={kind}
							data-source={kind}
							cx="100"
							cy="100"
							r="90"
							pathLength="100"
							stroke="var(--series)"
							strokeDasharray={`${fraction} ${100 - fraction}`}
							strokeDashoffset={-start}
						/>
					);
				})}
			</svg>
			<span>{chosen ? "全部已收录" : "已收录"}</span>
			<strong style={{ fontSize: `${Math.min(24, 116 / number.length)}cqw` }}>{number}</strong>
		</div>
	);
}

export function Heatmap({ stats, year }: { stats: Distribution; year: number }) {
	const [selected, setSelected] = useState<number>();
	const [source, setSource] = useState<Kind>();
	const [detail, setDetail] = useState("");
	const entries = [...stats.months];
	const kinds = (Object.keys(categories) as Kind[])
		.filter((k) => stats.kinds.get(k))
		.sort((a, b) => (stats.kinds.get(b) ?? 0) - (stats.kinds.get(a) ?? 0));
	const kind = source && kinds.includes(source) ? source : undefined;
	const indexRows = (Object.keys(indexes) as Index[]).filter((label) =>
		entries.some(([, m]) => m.indexes.includes(label)),
	);
	const years = [
		...new Set(entries.filter(([, m]) => !kind || m.kinds.has(kind)).map(([key]) => Number(key.slice(0, 4)))),
	].sort((a, b) => b - a);
	const current = selected && years.includes(selected) ? selected : (years.find((y) => y <= year) ?? years[0]);
	const months = numbers.map((n) => `${current}-${String(n).padStart(2, "0")}`);
	const undated = kind
		? (stats.kinds.get(kind) ?? 0) - entries.reduce((sum, [, m]) => sum + (m.kinds.get(kind) ?? 0), 0)
		: stats.undated;
	const active = detail.startsWith(`${current}-`) ? stats.months.get(detail) : undefined;
	const caption =
		active &&
		[...active.kinds]
			.filter(([k]) => !kind || k === kind)
			.map(([k, count]) => `${categories[k][0]} ${count.toLocaleString()} ${categories[k][1]}`)
			.concat(kind ? [] : active.indexes)
			.join(" · ");
	function cells(label: string, unit: string, value: (m: Month) => number) {
		if (!current) return null;
		const values = months.map((date) => {
			const m = stats.months.get(date);
			return m ? value(m) : 0;
		});
		const peak = Math.max(...values, 1);
		return values.map((count, i) => {
			const date = months[i] ?? "";
			const text = `${date} · ${label}${unit ? ` ${count.toLocaleString()} ${unit}` : ""}`;
			return (
				<button
					key={date}
					type="button"
					disabled={!count}
					className="asset-cell"
					title={text}
					aria-label={text}
					aria-pressed={Boolean(count && date === detail)}
					onClick={() => setDetail(detail === date ? "" : date)}
				>
					<span style={{ opacity: count ? 0.16 + 0.84 * (count / peak) : 0 }} />
				</button>
			);
		});
	}
	return (
		<div className="asset-chart" data-dense={!kind && kinds.length > 5}>
			<Total stats={stats} kinds={kinds} kind={kind} />
			<div className="asset-ledger">
				<div
					className="asset-grid"
					data-dated={Boolean(current)}
					data-long={kinds.some((k) => (stats.kinds.get(k) ?? 0) >= 1000000)}
				>
					<div className="asset-columns">
						{kind ? (
							<button
								type="button"
								onClick={() => {
									setSource(undefined);
									setDetail("");
								}}
							>
								全部来源
							</button>
						) : (
							<span>{stats.total ? "分类总量" : "月度索引"}</span>
						)}
						{current && (
							<div className="asset-year">
								{current} 年
								{years.length > 1 && (
									<>
										<ChevronDown size={13} />
										<select
											aria-label="切换年份"
											value={current}
											onChange={(e) => {
												setSelected(Number(e.target.value));
												setDetail("");
											}}
										>
											{years.map((y) => (
												<option key={y} value={y}>
													{y} 年
												</option>
											))}
										</select>
									</>
								)}
							</div>
						)}
					</div>
					{current && numbers.map((n) => <span key={n}>{n}</span>)}
					{kinds
						.filter((k) => !kind || kind === k)
						.map((k) => {
							const [label, unit, Icon] = categories[k];
							return (
								<div className="asset-series" data-source={k} key={k}>
									<button
										className="asset-category"
										type="button"
										aria-label={`筛选${label}`}
										aria-pressed={kind === k}
										onClick={() => {
											setSource(kind ? undefined : k);
											setDetail("");
										}}
									>
										<Icon size={18} />
										{label}
										<strong style={{ "--digits": stats.kinds.get(k)?.toLocaleString().length } as React.CSSProperties}>
											{stats.kinds.get(k)?.toLocaleString()}
										</strong>
										<span>{unit}</span>
									</button>
									{cells(label, unit, (m) => m.kinds.get(k) ?? 0)}
								</div>
							);
						})}
					{!kind &&
						indexRows.map((label) => {
							const Icon = indexes[label];
							return (
								<div className="asset-series asset-index" key={label}>
									<div className="asset-category">
										<Icon size={15} />
										{label}
										<span>{entries.filter(([, m]) => m.indexes.includes(label)).length} 个月</span>
									</div>
									{cells(label, "", (m) => Number(m.indexes.includes(label)))}
								</div>
							);
						})}
				</div>
				<div className="asset-note" aria-live="polite">
					{caption ? (
						`${detail}　${caption}`
					) : (
						<>
							{undated > 0 && `${undated.toLocaleString()} 条无日期，已计入总数。`}
							{indexRows.length > 0 && !kind && "索引和月记不计入总数。"}
						</>
					)}
				</div>
			</div>
		</div>
	);
}
