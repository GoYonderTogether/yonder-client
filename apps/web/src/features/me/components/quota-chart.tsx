import type { QuotaPool, QuotaResponse, UsageOverview } from "@yonder/protocol";
import { Button, EmptyState, Segmented } from "@yonder/ui-components";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { share } from "./quota-share.ts";

export type QuotaRange = "cycle" | "7d";

export const POOL_ORDER: readonly QuotaPool[] = ["main", "background", "coding", "external", "tools"];

/** Each pool's colour, validated as a set for both themes (tokens.css, quota pools). */
export const POOL_COLOR: Record<QuotaPool, string> = {
	main: "var(--color-pool-main)",
	background: "var(--color-pool-background)",
	coding: "var(--color-pool-coding)",
	external: "var(--color-pool-external)",
	tools: "var(--color-pool-tools)",
};

export function formatExact(value: number, locale: string, signed = false): string {
	return new Intl.NumberFormat(locale, signed ? { signDisplay: "exceptZero" } : {}).format(value);
}

export function remainingPercent({ granted, remaining }: { granted: number; remaining: number }) {
	return granted > 0 ? Math.min(100, Math.max(0, (remaining / granted) * 100)) : 0;
}
export function formatQuota(value: number, locale: string, signed = false): string {
	const abs = Math.abs(value);
	if (abs === 0) return "0";
	if (abs < 100_000) return formatExact(value, locale, signed);
	const number = new Intl.NumberFormat(locale, {
		maximumFractionDigits: abs >= 1_000_000 ? 1 : 3,
		...(signed ? { signDisplay: "exceptZero" } : {}),
	}).format(value / 1_000_000);
	return `${number}M`;
}

export function formatTokens(value: number, locale: string) {
	return formatExact(value, locale);
}

/** An Asia/Shanghai day (`YYYY-MM-DD`) as the reader writes a date, without a year. */
export function formatDay(date: string, locale: string, weekday = false): string {
	return new Intl.DateTimeFormat(locale, {
		month: "numeric",
		day: "numeric",
		...(weekday ? { weekday: "short" } : {}),
		timeZone: "Asia/Shanghai",
	}).format(new Date(`${date}T12:00:00+08:00`));
}

/** The current cycle or the last seven days; one switch, above the chart it filters. */
export function RangeSwitch({
	range,
	onRange,
	daily = false,
}: {
	daily?: boolean;
	range: QuotaRange;
	onRange: (range: QuotaRange) => void;
}) {
	const { t } = useTranslation();
	return (
		<Segmented
			className="self-start"
			aria-label={t("me.quota.rangeLabel")}
			value={range}
			onChange={(value) => onRange(value === "7d" ? "7d" : "cycle")}
			options={[
				{ value: "cycle", label: t(daily ? "me.quota.rangeToday" : "me.quota.rangeCycle") },
				{ value: "7d", label: t("me.quota.range7d") },
			]}
		/>
	);
}

/** What happens when a pool runs out, in one line; the main pool has no such rule. */
export function poolRule(pool: QuotaPool, quota: QuotaResponse, t: TFunction, locale: string): string | null {
	if (pool === "main") return null;
	const rule = quota.overflow[pool];
	if (!rule?.overflow) return t("me.quota.poolNoOverflow");
	const overflow = rule.rate === 1 ? t("me.quota.poolOverflowSame") : t("me.quota.poolOverflow", { rate: rule.rate });
	if (!rule.floor) return overflow;
	const floor = share(rule.floor, quota.pools.main.daily?.granted ?? quota.pools.main.granted, locale);
	return `${overflow} · ${floor === "—" ? t("me.quota.hasFloor") : t("me.quota.floor", { floor })}`;
}

/** One pool's bar, in the pool's colour. */
export function PoolMeter({ pool, percent, large = false }: { pool: QuotaPool; percent: number; large?: boolean }) {
	return (
		<div
			className={`w-full overflow-hidden rounded-[var(--radius-full)] bg-[var(--color-pool-track)] ${large ? "h-[var(--spacing-3)]" : "h-[var(--spacing-1)]"}`}
		>
			<div
				className="h-full rounded-[var(--radius-full)]"
				style={{ width: `${Math.max(0, Math.min(100, percent))}%`, background: POOL_COLOR[pool] }}
			/>
		</div>
	);
}

/** Across cycles, compare each day with total spend in this pool, never with today’s grant. */
export function QuotaChart({
	overview,
	pool,
	quota,
	onOpenDay,
}: {
	overview: UsageOverview;
	pool: QuotaPool;
	quota: QuotaResponse;
	onOpenDay: (date: string) => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const [active, setActive] = useState<string | null>(null);
	const [table, setTable] = useState(false);
	const granted = quota.pools[pool]?.daily?.granted ?? quota.pools[pool]?.granted;
	const unified = !!quota.resetCards;
	const rows = overview.daily.map((day) => ({
		date: day.date,
		value: unified ? day.cost.main + day.cost.tools + day.cost.background + day.cost.coding : (day.cost[pool] ?? 0),
	}));
	const total = rows.reduce((sum, day) => sum + day.value, 0);
	const current =
		total === (quota.pools[pool].daily ?? quota.pools[pool]).used &&
		overview.range.kind === "cycle" &&
		Date.parse(overview.range.start) >= Date.parse(quota.cycle.start) &&
		Date.parse(overview.range.end) <= Date.parse(quota.cycle.resetsAt) &&
		granted > 0;
	const format = (n: number) => share(n, current ? granted : total, locale);
	const basis = current
		? t("me.quota.usedPercent", { amount: format(total) })
		: t(overview.range.kind === "7d" ? "me.quota.dailyShareWeek" : "me.quota.dailySharePeriod");
	const max = Math.max(0, ...rows.map((d) => d.value));
	const focused = rows.find((d) => d.date === active);
	if (max === 0) return <EmptyState variant="inline" title={t("me.quota.chartEmpty")} />;
	const single = rows.length === 1 ? rows[0] : undefined;
	if (single && current) {
		return (
			<button
				type="button"
				className="flex flex-col gap-[var(--spacing-2)] text-body tabular-nums"
				onClick={() => onOpenDay(single.date)}
				aria-label={t("me.quota.chartBar", { date: formatDay(single.date, locale), total: format(single.value) })}
			>
				<span className="flex flex-wrap items-center gap-[var(--spacing-3)]">
					<span className="text-[var(--color-accent-text)]">{formatDay(single.date, locale, true)}</span>
					{t("me.quota.usedPercent", { amount: format(single.value) })}
				</span>
				<PoolMeter pool={pool} percent={remainingPercent({ granted, remaining: single.value })} large />
			</button>
		);
	}
	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			<div className="flex flex-wrap items-center gap-[var(--spacing-3)]">
				<p aria-live="polite" className="text-body text-[var(--color-text-secondary)]">
					{focused && !table ? `${formatDay(focused.date, locale, true)} · ${format(focused.value)}` : basis}
				</p>
				{!unified ? (
					<Button
						className="min-h-[var(--hit-target)] min-w-[var(--hit-target)]"
						size="sm"
						variant="link"
						onClick={() => setTable(!table)}
						aria-pressed={table}
					>
						{table ? t("me.quota.chartBars") : t("me.quota.chartTable")}
					</Button>
				) : null}
			</div>
			{table ? (
				<table className="w-full text-caption tabular-nums">
					<thead>
						<tr>
							<th scope="col" className="text-start">
								{t("me.quota.chartDate")}
							</th>
							<th scope="col" className="text-end">
								{t(current ? "me.quota.used" : "me.quota.spendShare")}
							</th>
						</tr>
					</thead>
					<tbody>
						{rows
							.filter((d) => d.value > 0)
							.reverse()
							.map((d) => (
								<tr key={d.date} className="border-t border-[var(--color-border-subtle)]">
									<th scope="row" className="py-[var(--spacing-2)] text-start font-normal">
										<button
											type="button"
											className="text-[var(--color-accent-text)] hover:underline"
											onClick={() => onOpenDay(d.date)}
										>
											{formatDay(d.date, locale, true)}
										</button>
									</th>
									<td className="text-end">{format(d.value)}</td>
								</tr>
							))}
					</tbody>
				</table>
			) : (
				<div>
					{rows.length <= 7 ? (
						<div aria-hidden="true" className="flex text-micro text-[var(--color-text-secondary)] tabular-nums">
							{rows.map((d) => (
								<span key={d.date} className="min-w-0 flex-1 text-center">
									{format(d.value)}
								</span>
							))}
						</div>
					) : null}
					<div className="flex h-[calc(var(--spacing-16)*2)] items-stretch border-b border-[var(--color-border)]">
						{rows.map((d) => (
							<button
								type="button"
								key={d.date}
								disabled={!d.value}
								aria-label={t("me.quota.chartBar", { date: formatDay(d.date, locale), total: format(d.value) })}
								onPointerEnter={() => setActive(d.date)}
								onPointerLeave={() => setActive(null)}
								onFocus={() => setActive(d.date)}
								onBlur={() => setActive(null)}
								onClick={() => onOpenDay(d.date)}
								className="flex min-w-0 flex-1 items-end justify-center hover:bg-[var(--color-bg-hover)]"
							>
								{d.value > 0 ? (
									<span
										className="block w-[min(24px,70%)] rounded-t-[var(--radius-xs)]"
										style={{ height: `${(d.value / max) * 100}%`, minHeight: "2px", background: POOL_COLOR[pool] }}
									/>
								) : null}
							</button>
						))}
					</div>
					<div
						aria-hidden="true"
						className="flex justify-between pt-[var(--spacing-1)] text-micro text-[var(--color-text-tertiary)]"
					>
						{rows[0] ? formatDay(rows[0].date, locale) : null}
						<span>{formatDay(rows.at(-1)?.date ?? "", locale)}</span>
					</div>
				</div>
			)}
		</div>
	);
}
