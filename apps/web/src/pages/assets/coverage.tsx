import type { MemoryCoverage } from "@yonder/api-client";
import {
	AudioLines,
	Bot,
	CalendarDays,
	Camera,
	ChevronDown,
	File,
	Files,
	Images,
	MessageCircle,
	MessagesSquare,
	NotebookPen,
	Scan,
	Video,
} from "lucide-react";
import { useState } from "react";

export const categories = {
	wechat: ["微信", "条", MessagesSquare],
	ai: ["AI 对话", "条", Bot],
	chat: ["消息", "条", MessageCircle],
	photo: ["照片", "张", Camera],
	audio: ["录音", "段", AudioLines],
	note: ["笔记", "篇", NotebookPen],
	screenshot: ["截图", "张", Scan],
	video: ["视频", "段", Video],
	doc: ["工作文件", "份", Files],
	other: ["其他", "条", File],
} as const;
const indexes = { 相册索引: Images, 相册月记: NotebookPen, 日历索引: CalendarDays };
type Kind = keyof typeof categories;
type Index = keyof typeof indexes;
type Month = { count: number; kinds: Map<Kind, number>; indexes: Index[] };
export function renderSourceCount(kind: string, count: number) {
	const [label, unit] = Object.hasOwn(categories, kind) ? categories[kind as Kind] : categories.other;
	return `${label} ${count.toLocaleString()} ${unit}`;
}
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

function Total({
	stats,
	kinds,
	chosen,
	inventory,
	expanded,
	select,
}: {
	stats: Distribution;
	kinds: Kind[];
	chosen: Kind | undefined;
	inventory: boolean;
	expanded: boolean;
	select: (kind?: Kind) => void;
}) {
	const label = stats.total ? (inventory ? "已盘点" : "已收录") : "索引与月记覆盖";
	const number = stats.total ? stats.total.toLocaleString() : `${stats.months.size} 个月`;
	let offset = 0;
	return (
		<button
			type="button"
			className="asset-total"
			aria-label={`${label} ${number}${stats.total ? " 条" : ""}`}
			aria-expanded={expanded}
			title="查看统计说明"
			onClick={(e) => {
				const target = e.target instanceof Element ? e.target.closest("circle")?.getAttribute("data-source") : null;
				select(kinds.find((k) => k === target));
			}}
		>
			{stats.total > 0 && (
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
							>
								<title>{renderSourceCount(kind, stats.kinds.get(kind) ?? 0)}</title>
							</circle>
						);
					})}
				</svg>
			)}
			<span>{label}</span>
			<strong style={{ fontSize: `${Math.min(24, 116 / number.length)}cqw` }}>{number}</strong>
		</button>
	);
}
export function Heatmap({
	stats,
	year,
	inventory = false,
}: {
	stats: Distribution;
	year: number;
	inventory?: boolean;
}) {
	const [selected, setSelected] = useState<number>();
	const [source, setSource] = useState<Kind | Index>();
	const [about, setAbout] = useState(false);
	const [detail, setDetail] = useState<{ date: string; label: string }>();
	function filter(next?: Kind | Index) {
		setSource(source === next ? undefined : next);
		setDetail(undefined);
		setAbout(false);
	}
	const entries = [...stats.months];
	const kinds = (Object.keys(categories) as Kind[])
		.filter((k) => stats.kinds.get(k))
		.sort((a, b) => (stats.kinds.get(b) ?? 0) - (stats.kinds.get(a) ?? 0));
	const kind = kinds.find((k) => k === source);
	const indexRows = (Object.keys(indexes) as Index[]).filter((label) =>
		entries.some(([, m]) => m.indexes.includes(label)),
	);
	const index = indexRows.find((i) => i === source);
	const filtered = kind ?? index;
	const matched = entries.filter(([, m]) => (kind ? m.kinds.has(kind) : !index || m.indexes.includes(index)));
	const years = [...new Set(matched.map(([key]) => Number(key.slice(0, 4))))].sort((a, b) => b - a);
	const current = selected && years.includes(selected) ? selected : (years.find((y) => y <= year) ?? years[0]);
	const months = numbers.map((n) => `${current}-${String(n).padStart(2, "0")}`);
	const undated = index
		? 0
		: kind
			? (stats.kinds.get(kind) ?? 0) - entries.reduce((sum, [, m]) => sum + (m.kinds.get(kind) ?? 0), 0)
			: stats.undated;
	const active = detail?.date.startsWith(`${current}-`) ? stats.months.get(detail.date) : undefined;
	const inYear = matched.filter(([month]) => month.startsWith(`${current}-`));
	const yearCount = inYear.reduce((sum, [, m]) => sum + (kind ? (m.kinds.get(kind) ?? 0) : m.count), 0);
	const toggleAbout = () => {
		setDetail(undefined);
		setAbout(!about);
	};

	const caption =
		active &&
		(index ||
			[...active.kinds]
				.filter(([k]) => !kind || k === kind)
				.map(([k, count]) => renderSourceCount(k, count))
				.concat(kind ? [] : active.indexes)
				.join(" · "));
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
			const pressed = Boolean(count && date === detail?.date && detail.label === label);
			return (
				<button
					key={date}
					type="button"
					disabled={!count}
					className="asset-cell"
					title={text}
					aria-label={text}
					aria-pressed={pressed}
					onClick={() => {
						setAbout(false);
						setDetail(pressed ? undefined : { date, label });
					}}
				>
					<span style={{ opacity: count ? 0.16 + 0.84 * (count / peak) : 0 }} />
				</button>
			);
		});
	}
	return (
		<div className="asset-chart" data-dense={!filtered && kinds.length > 5}>
			<Total
				stats={stats}
				kinds={kinds}
				chosen={kind}
				inventory={inventory}
				expanded={about}
				select={(k) => (k ? filter(k) : toggleAbout())}
			/>
			<div className="asset-ledger">
				<div
					className="asset-grid"
					data-dated={Boolean(current)}
					data-long={kinds.some((k) => (stats.kinds.get(k) ?? 0) >= 1000000)}
				>
					<div className="asset-columns">
						{filtered ? (
							<button
								type="button"
								onClick={() => {
									filter();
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
												setDetail(undefined);
												setAbout(false);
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
						.filter((k) => !filtered || kind === k)
						.map((k) => {
							const [label, unit, Icon] = categories[k];
							return (
								<div className="asset-series" data-source={k} key={k}>
									<button
										className="asset-category"
										type="button"
										aria-label={`筛选${label}`}
										aria-pressed={kind === k}
										onClick={() => filter(k)}
									>
										<Icon size={18} />
										{k === "doc" ? (
											<span className="asset-doc-label">
												<span className="asset-doc-prefix">工作</span>文件
											</span>
										) : (
											label
										)}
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
						indexRows
							.filter((label) => !index || label === index)
							.map((label) => {
								const Icon = indexes[label];
								return (
									<div className="asset-series asset-index" key={label}>
										<button
											type="button"
											className="asset-category"
											aria-label={`筛选${label}`}
											aria-pressed={index === label}
											onClick={() => filter(label)}
										>
											<Icon size={15} />
											{label}
											<span>{entries.filter(([, m]) => m.indexes.includes(label)).length} 个月</span>
										</button>
										{cells(label, "", (m) => Number(m.indexes.includes(label)))}
									</div>
								);
							})}
				</div>
				<div className="asset-note" aria-live="polite">
					{caption ? (
						<span>
							{detail?.date}　{caption}
						</span>
					) : (
						<>
							{current && (
								<span>
									{current} 年 · {index || !stats.total ? `${inYear.length} 个月` : `${yearCount.toLocaleString()} 条`}
									　
								</span>
							)}
							{undated > 0 && `${undated.toLocaleString()} 条无日期，已计入总数。 `}
							<button type="button" aria-expanded={about} onClick={toggleAbout}>
								{about ? "收起" : "统计说明"}
							</button>
							{about && (
								<div>
									{inventory
										? "盘点量来自设备授权范围，与已收录记录可能重叠，分别计数。"
										: "已收录量按保存的记录计数。"}
									分类显示历年总量，色块显示所选年份的每月分布。{indexRows.length > 0 && "索引和月记只计覆盖月份。"}
								</div>
							)}
						</>
					)}
				</div>
			</div>
		</div>
	);
}
