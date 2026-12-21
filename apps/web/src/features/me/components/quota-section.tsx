import type { QuotaPool, QuotaResponse, UsagePurpose } from "@yonder/protocol";
import { Button, FormSection, ListGroup, ListRow } from "@yonder/ui-components";
import { useQuota, useQuotaConfig, useQuotaRates, useUsageOverview } from "@yonder/ui-data";
import type { TFunction } from "i18next";
import { ChartColumn, ChevronRight, Gift } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	formatDay,
	formatQuota,
	formatTokens,
	POOL_ORDER,
	PoolMeter,
	poolRule,
	QuotaChart,
	type QuotaRange,
	RangeSwitch,
} from "./quota-chart.tsx";
import {
	QuotaDayPage,
	QuotaLedger,
	QuotaPoolPage,
	QuotaPurposePage,
	QuotaRatesSection,
	QuotaRunList,
} from "./quota-details.tsx";

// --- Chat low-quota banner ---

export interface QuotaLowBannerProps {
	quota: QuotaResponse;
	onOpenInvite: () => void;
	onOpenUsage: () => void;
}

export function exhaustedPools(quota: QuotaResponse): QuotaPool[] {
	if (quota.pools.main.remaining <= 0) return ["main"];
	return POOL_ORDER.filter((pool) => pool in quota.pools).filter((pool) => {
		if (pool === "main" || pool === "external" || quota.pools[pool].remaining > 0) return false;
		return !quota.overflow[pool].overflow;
	});
}

export function QuotaLowBanner({ quota, onOpenInvite, onOpenUsage }: QuotaLowBannerProps) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const pools = exhaustedPools(quota);
	if (pools.length === 0) return null;
	const reset = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
		new Date(quota.cycle.resetsAt),
	);
	const labels = new Intl.ListFormat(locale, { type: "conjunction" }).format(
		pools.map((pool) => t(`me.quota.pools.${pool}`)),
	);
	return (
		<section
			role="status"
			className="flex flex-wrap items-center gap-x-[var(--spacing-3)] gap-y-[var(--spacing-2)] rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]"
		>
			<p className="min-w-0 flex-1">
				<span className="text-[var(--color-text-primary)]">{t("me.quota.bannerUsedUp", { pools: labels })}</span>
				{" · "}
				{t("me.quota.bannerResets", { date: reset })}
			</p>
			<div className="flex shrink-0 items-center gap-[var(--spacing-1)]">
				<Button size="sm" variant="link" onClick={onOpenInvite}>
					<Gift size={16} aria-hidden="true" />
					{t("me.quota.bannerInvite")}
				</Button>
				<Button size="sm" variant="link" onClick={onOpenUsage}>
					<ChartColumn size={16} aria-hidden="true" />
					{t("me.quota.bannerUsage")}
				</Button>
			</div>
		</section>
	);
}

// --- Pool meters ---

function QuotaMeters({ quota, onOpenPool }: { quota: QuotaResponse; onOpenPool: (pool: QuotaPool) => void }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const config = useQuotaConfig(quota.configVersion);
	const main = quota.pools.main;
	const reset = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric" }).format(
		new Date(quota.cycle.resetsAt),
	);
	const monthly = config.data?.monthly.main;
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<button
				type="button"
				aria-label={t("me.quota.openPool", { pool: t("me.quota.pools.main") })}
				onClick={() => onOpenPool("main")}
				className="group flex flex-col gap-[var(--spacing-2)] rounded-[var(--radius-control)] p-[var(--spacing-1)] text-start hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
			>
				<span className="flex items-center justify-between gap-[var(--spacing-3)] text-caption text-[var(--color-text-secondary)]">
					<span className="flex items-center gap-[var(--spacing-1)]">
						{t("me.quota.pools.main")}
						<ChevronRight size={16} aria-hidden="true" className="text-[var(--color-text-tertiary)]" />
					</span>
					{monthly ? <span>{t("me.quota.refill", { date: reset, amount: formatQuota(monthly, locale) })}</span> : null}
				</span>
				<span className="flex flex-wrap items-baseline gap-x-[var(--spacing-2)]">
					<span className="text-display font-semibold text-[var(--color-text-primary)]">
						{formatQuota(main.remaining, locale)}
					</span>
					<span className="text-body text-[var(--color-text-secondary)]">
						{t("me.quota.ofGranted", { amount: formatQuota(main.granted, locale) })}
					</span>
				</span>
				<PoolMeter pool="main" percent={main.remainingPercent} large />
				<span className="flex justify-end gap-[var(--spacing-3)] text-caption text-[var(--color-text-tertiary)]">
					<span className="tabular-nums">
						{t("me.quota.remainingPercent", { percent: Math.round(main.remainingPercent) })}
					</span>
				</span>
			</button>
			<div className="grid grid-cols-4 gap-[var(--spacing-2)]">
				{POOL_ORDER.filter((pool) => pool !== "main" && pool in quota.pools).map((pool) => (
					<button
						key={pool}
						type="button"
						aria-label={t("me.quota.openPool", { pool: t(`me.quota.pools.${pool}`) })}
						onClick={() => onOpenPool(pool)}
						className="flex min-w-0 flex-col gap-[var(--spacing-1)] rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)] text-start hover:bg-[var(--color-bg-subtle-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
					>
						<span className="truncate text-caption text-[var(--color-text-secondary)]">
							{t(`me.quota.pools.${pool}`)}
						</span>
						<span className="text-h3 font-semibold text-[var(--color-text-primary)]">
							{formatQuota(quota.pools[pool].remaining, locale)}
						</span>
						<PoolMeter pool={pool} percent={quota.pools[pool].remainingPercent} />
						<span className="line-clamp-2 text-micro text-[var(--color-text-tertiary)]">
							{poolRule(pool, quota, t)}
						</span>
					</button>
				))}
			</div>
			<UnitNote />
		</div>
	);
}

function UnitNote() {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const rates = useQuotaRates();
	if (!rates.data) return null;
	const yuan = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(1_000_000 / rates.data.quotaPerYuan);
	const baseline = rates.data.items.find((item) => item.name === rates.data.baseline);
	return (
		<p className="px-[var(--spacing-1)] text-caption text-[var(--color-text-tertiary)]">
			{baseline && baseline.input > 0
				? t("me.quota.unitNoteTokens", {
						yuan,
						name: baseline.name,
						tokens: formatTokens(1_000_000 / baseline.input, locale),
					})
				: t("me.quota.unitNote", { yuan })}
		</p>
	);
}

// --- Section & sub-page routing ---

export type QuotaPage =
	| { kind: "pool"; pool: QuotaPool }
	| { kind: "day"; date: string }
	| { kind: "purpose"; purpose: UsagePurpose }
	| { kind: "runs" }
	| { kind: "ledger" }
	| { kind: "rates" };

const PURPOSES: readonly UsagePurpose[] = [
	"chat",
	"subtask",
	"scheduled",
	"meeting",
	"memory",
	"compact",
	"outward",
	"visiting",
	"other",
];

export function parseQuotaPage(page: string | null): QuotaPage | null {
	if (!page) return null;
	if (page.endsWith("-7d") && (page.startsWith("pool-") || page.startsWith("purpose-"))) page = page.slice(0, -3);
	if (page === "runs" || page === "ledger" || page === "rates") return { kind: page };
	const [kind, value = ""] = [page.slice(0, page.indexOf("-")), page.slice(page.indexOf("-") + 1)];
	if (kind === "pool" && (POOL_ORDER as readonly string[]).includes(value)) return { kind, pool: value as QuotaPool };
	if (kind === "day" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return { kind, date: value };
	if (kind === "purpose" && (PURPOSES as readonly string[]).includes(value))
		return { kind, purpose: value as UsagePurpose };
	return null;
}

export function quotaPagePath(page: QuotaPage): string {
	switch (page.kind) {
		case "pool":
			return `pool-${page.pool}`;
		case "day":
			return `day-${page.date}`;
		case "purpose":
			return `purpose-${page.purpose}`;
		default:
			return page.kind;
	}
}

export function quotaPageTitle(page: QuotaPage, t: TFunction, locale: string): string {
	switch (page.kind) {
		case "pool":
			return t(`me.quota.pools.${page.pool}`);
		case "day":
			return formatDay(page.date, locale, true);
		case "purpose":
			return t(`me.quota.purposes.${page.purpose}`);
		case "runs":
			return t("me.quota.allRuns");
		case "ledger":
			return t("me.quota.ledger");
		case "rates":
			return t("me.quota.rates");
	}
}

export function QuotaSection({
	page = null,
	onOpenPage = () => undefined,
	checkoutEntry,
}: {
	page?: string | null;
	onOpenPage?: (page: string) => void;
	checkoutEntry?: ReactNode;
}) {
	const { t } = useTranslation();
	const quota = useQuota();
	const [range, setRange] = useState<QuotaRange>(page?.endsWith("-7d") ? "7d" : "cycle");
	const open = (next: QuotaPage) => {
		const inheritRange = range === "7d" && (next.kind === "pool" || next.kind === "purpose");
		onOpenPage(quotaPagePath(next) + (inheritRange ? "-7d" : ""));
	};
	const sub = parseQuotaPage(page);

	if (!quota.data) {
		return quota.isError ? (
			<Button variant="link" onClick={() => void quota.refetch()}>
				{t("app.retry")}
			</Button>
		) : (
			<p role="status">{t("app.loading")}</p>
		);
	}
	switch (sub?.kind) {
		case "pool":
			return (
				<QuotaPoolPage
					quota={quota.data}
					pool={sub.pool}
					range={range}
					onRange={setRange}
					onOpenDay={(date) => open({ kind: "day", date })}
				/>
			);
		case "day":
			return <QuotaDayPage date={sub.date} />;
		case "purpose":
			return <QuotaPurposePage purpose={sub.purpose} range={range} />;
		case "runs":
			return <QuotaRunList filter={{}} />;
		case "ledger":
			return <QuotaLedger />;
		case "rates":
			return <QuotaRatesSection />;
	}
	return (
		<div className="flex flex-col gap-[var(--spacing-6)]">
			<QuotaMeters quota={quota.data} onOpenPool={(pool) => open({ kind: "pool", pool })} />
			{checkoutEntry}
			<Overview
				range={range}
				onRange={setRange}
				onOpenDay={(date) => open({ kind: "day", date })}
				onOpenPurpose={(purpose) => open({ kind: "purpose", purpose })}
			/>
			<ListGroup>
				<ListRow title={t("me.quota.allRuns")} chevron onClick={() => open({ kind: "runs" })} />
				<ListRow title={t("me.quota.ledger")} chevron onClick={() => open({ kind: "ledger" })} />
				<ListRow title={t("me.quota.rates")} chevron onClick={() => open({ kind: "rates" })} />
			</ListGroup>
		</div>
	);
}

function Overview({
	range,
	onRange,
	onOpenDay,
	onOpenPurpose,
}: {
	range: QuotaRange;
	onRange: (range: QuotaRange) => void;
	onOpenDay: (date: string) => void;
	onOpenPurpose: (purpose: UsagePurpose) => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const overview = useUsageOverview(range);
	const total = overview.data?.totals.cost ?? 0;
	return (
		<>
			<FormSection
				title={
					<span className="flex items-center justify-between gap-[var(--spacing-3)]">
						{t("me.quota.chartTitle")}
						<RangeSwitch range={range} onRange={onRange} />
					</span>
				}
			>
				{overview.data ? (
					<QuotaChart overview={overview.data} onOpenDay={onOpenDay} />
				) : overview.isError ? (
					<Button variant="link" onClick={() => void overview.refetch()}>
						{t("app.retry")}
					</Button>
				) : (
					<p role="status" className="text-caption">
						{t("app.loading")}
					</p>
				)}
			</FormSection>
			{overview.data?.byPurpose.length ? (
				<ListGroup title={t("me.quota.whereTitle")}>
					{overview.data.byPurpose.map((entry) => (
						<ListRow
							key={entry.purpose}
							title={t(`me.quota.purposes.${entry.purpose}`)}
							subtitle={t("me.quota.times", { count: entry.runs })}
							trailing={
								<span className="tabular-nums text-[var(--color-text-primary)]">
									{formatQuota(entry.cost, locale)}
									<span className="ms-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)]">
										{total ? `${Math.round((entry.cost / total) * 100)}%` : ""}
									</span>
								</span>
							}
							chevron
							onClick={() => onOpenPurpose(entry.purpose)}
						/>
					))}
				</ListGroup>
			) : null}
		</>
	);
}
