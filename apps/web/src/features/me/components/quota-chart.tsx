import type { QuotaPool, QuotaResponse, UsageOverview } from "@yonder/protocol";
import { Button, EmptyState, Segmented } from "@yonder/ui-components";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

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

export function formatTokens(value: number, locale: string): string {
	if (Math.abs(value) < 100_000) return formatExact(Math.round(value), locale);
	return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value / 1_000_000)}M`;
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

/** A quota figure in millions; hover or tap shows the exact number behind it. */
export function QuotaNumber({ value, locale, signed = false }: { value: number; locale: string; signed?: boolean }) {
	const [expanded, setExpanded] = useState(false);
	const exact = formatExact(value, locale, signed);
	return (
		<button
			type="button"
			title={exact}
			aria-label={exact}
			onClick={(event) => {
				event.stopPropagation();
				setExpanded(!expanded);
			}}
			className="tabular-nums focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
		>
			{expanded ? exact : formatQuota(value, locale, signed)}
		</button>
	);
}

/** This quota month or the last seven days; one switch, above the chart it filters. */
export function RangeSwitch({ range, onRange }: { range: QuotaRange; onRange: (range: QuotaRange) => void }) {
	const { t } = useTranslation();
	return (
		<Segmented
			aria-label={t("me.quota.rangeLabel")}
			value={range}
			onChange={(value) => onRange(value === "7d" ? "7d" : "cycle")}
			options={[
				{ value: "cycle", label: t("me.quota.rangeCycle") },
				{ value: "7d", label: t("me.quota.range7d") },
			]}
		/>
	);
}

/** What happens when a pool runs out, in one line; the main pool has no such rule. */
export function poolRule(pool: QuotaPool, quota: QuotaResponse, t: TFunction): string | null {
	if (pool === "main") return null;
	const rule = quota.overflow[pool];
	if (!rule?.overflow) return t("me.quota.poolNoOverflow");
	return rule.rate === 1 ? t("me.quota.poolOverflowSame") : t("me.quota.poolOverflow", { rate: rule.rate });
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

type Day = UsageOverview["daily"][number];

/**
 * Daily spending, one stacked column per day in the fixed pool order (main at the base).
 */
export function QuotaChart({
	overview,
	pools: requestedPools = POOL_ORDER,
	onOpenDay,
}: {
	overview: UsageOverview;
	pools?: readonly QuotaPool[];
	onOpenDay: (date: string) => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const [active, setActive] = useState<string | null>(null);
	const [table, setTable] = useState(false);
	const days = overview.daily;
	const pools = requestedPools.filter((pool) => days.some((day) => (day.cost[pool] ?? 0) > 0));
	const total = (day: Day) => pools.reduce((sum, pool) => sum + (day.cost[pool] ?? 0), 0);
	const max = Math.max(0, ...days.map(total));
	const focused = days.find((day) => day.date === active);
	const rangeTotal = days.reduce((sum, day) => sum + total(day), 0);
	if (max === 0) return <EmptyState variant="page" title={t("me.quota.chartEmpty")} />;
	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			<div className="flex min-h-[var(--spacing-12)] items-start justify-between gap-[var(--spacing-3)]">
				<Readout day={focused} pools={pools} total={rangeTotal} locale={locale} />
				<Button size="sm" variant="link" onClick={() => setTable(!table)} aria-pressed={table}>
					{table ? t("me.quota.chartBars") : t("me.quota.chartTable")}
				</Button>
			</div>
			{table ? (
				<DayTable days={days} pools={pools} locale={locale} onOpenDay={onOpenDay} />
			) : (
				<div className="pt-[var(--spacing-4)]">
					<div className="relative h-[calc(var(--spacing-16)*2)] border-b border-[var(--color-border)]">
						<span
							aria-hidden="true"
							className="absolute inset-x-0 top-0 border-t border-[var(--color-border-subtle)]"
						/>
						<span
							aria-hidden="true"
							className="absolute top-0 left-0 -translate-y-full pb-[2px] text-micro tabular-nums text-[var(--color-text-tertiary)]"
						>
							{formatQuota(max, locale)}
						</span>
						<div className="absolute inset-0 flex items-stretch">
							{days.map((day) => {
								const value = total(day);
								const parts = pools.filter((pool) => (day.cost[pool] ?? 0) > 0);
								return (
									<button
										key={day.date}
										type="button"
										disabled={value === 0}
										aria-label={t("me.quota.chartBar", {
											date: formatDay(day.date, locale),
											total: formatQuota(value, locale),
										})}
										onPointerEnter={() => setActive(day.date)}
										onPointerLeave={() => setActive(null)}
										onFocus={() => setActive(day.date)}
										onBlur={() => setActive(null)}
										onClick={() => onOpenDay(day.date)}
										className={`group flex h-full min-w-0 flex-1 flex-col-reverse items-center gap-[2px] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] ${active === day.date ? "bg-[var(--color-bg-hover)]" : ""}`}
									>
										{parts.map((pool, index) => (
											<span
												key={pool}
												className={`block w-[min(24px,70%)] shrink-0 ${index === parts.length - 1 ? "rounded-t-[var(--radius-xs)]" : ""}`}
												style={{
													height: `calc(${((day.cost[pool] ?? 0) / max) * 100}% - 2px)`,
													minHeight: "2px",
													background: POOL_COLOR[pool],
												}}
											/>
										))}
									</button>
								);
							})}
						</div>
					</div>
					<div
						aria-hidden="true"
						className="flex justify-between pt-[var(--spacing-1)] text-micro text-[var(--color-text-tertiary)]"
					>
						<span>{days[0] ? formatDay(days[0].date, locale) : null}</span>
						<span>{days.at(-1) ? formatDay(days.at(-1)?.date ?? "", locale) : null}</span>
					</div>
				</div>
			)}
			{pools.length > 1 ? (
				<ul className="flex flex-wrap gap-x-[var(--spacing-4)] gap-y-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
					{pools.map((pool) => (
						<li key={pool} className="flex items-center gap-[var(--spacing-1)]">
							<span
								aria-hidden="true"
								className="size-[var(--spacing-2)] rounded-[var(--radius-xs)]"
								style={{ background: POOL_COLOR[pool] }}
							/>
							{t(`me.quota.pools.${pool}`)}
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}

function Readout({
	day,
	pools,
	total,
	locale,
}: {
	day: Day | undefined;
	pools: readonly QuotaPool[];
	total: number;
	locale: string;
}) {
	const { t } = useTranslation();
	if (!day)
		return (
			<p className="text-body text-[var(--color-text-secondary)]">
				{t("me.quota.chartTotal", { amount: formatQuota(total, locale) })}
			</p>
		);
	return (
		<div aria-live="polite" className="min-w-0 text-caption text-[var(--color-text-secondary)]">
			<p className="text-body text-[var(--color-text-primary)]">
				{formatDay(day.date, locale, true)} ·{" "}
				{formatQuota(
					pools.reduce((sum, pool) => sum + (day.cost[pool] ?? 0), 0),
					locale,
				)}
			</p>
			{pools.length > 1 ? (
				<p className="flex flex-wrap gap-x-[var(--spacing-3)]">
					{pools
						.filter((pool) => (day.cost[pool] ?? 0) > 0)
						.map((pool) => (
							<span key={pool} className="tabular-nums">
								{t(`me.quota.pools.${pool}`)} {formatQuota(day.cost[pool] ?? 0, locale)}
							</span>
						))}
				</p>
			) : null}
		</div>
	);
}

function DayTable({
	days,
	pools,
	locale,
	onOpenDay,
}: {
	days: Day[];
	pools: readonly QuotaPool[];
	locale: string;
	onOpenDay: (date: string) => void;
}) {
	const { t } = useTranslation();
	const rows = days.filter((day) => pools.some((pool) => (day.cost[pool] ?? 0) > 0)).reverse();
	return (
		<div className="overflow-x-auto">
			<table className="w-full text-caption tabular-nums">
				<thead className="text-[var(--color-text-tertiary)]">
					<tr>
						<th scope="col" className="py-[var(--spacing-1)] text-start font-normal">
							{t("me.quota.chartDate")}
						</th>
						{pools.length > 1
							? pools.map((pool) => (
									<th key={pool} scope="col" className="py-[var(--spacing-1)] text-end font-normal">
										{t(`me.quota.pools.${pool}`)}
									</th>
								))
							: null}
						<th scope="col" className="py-[var(--spacing-1)] text-end font-normal">
							{t("me.quota.chartDayTotal")}
						</th>
					</tr>
				</thead>
				<tbody className="text-[var(--color-text-primary)]">
					{rows.map((day) => (
						<tr key={day.date} className="border-t border-dashed border-[var(--color-border)]">
							<th scope="row" className="py-[var(--spacing-2)] text-start font-normal">
								<button
									type="button"
									className="text-[var(--color-accent-text)] hover:underline"
									onClick={() => onOpenDay(day.date)}
								>
									{formatDay(day.date, locale, true)}
								</button>
							</th>
							{pools.length > 1
								? pools.map((pool) => (
										<td key={pool} className="py-[var(--spacing-2)] text-end">
											{(day.cost[pool] ?? 0) ? formatQuota(day.cost[pool] ?? 0, locale) : "–"}
										</td>
									))
								: null}
							<td className="py-[var(--spacing-2)] text-end">
								{formatQuota(
									pools.reduce((sum, pool) => sum + (day.cost[pool] ?? 0), 0),
									locale,
								)}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
