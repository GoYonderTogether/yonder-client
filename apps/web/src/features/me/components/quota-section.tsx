import type { QuotaPool, QuotaResponse, UsagePurpose } from "@yonder/protocol";
import { Button, FormSection, ListGroup, ListRow } from "@yonder/ui-components";
import { useQuota, useUsageOverview } from "@yonder/ui-data";
import type { TFunction } from "i18next";
import { ChartColumn, ChevronRight, Gift } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	formatDay,
	POOL_ORDER,
	PoolMeter,
	QuotaChart,
	type QuotaRange,
	RangeSwitch,
	remainingPercent,
} from "./quota-chart.tsx";
import {
	QuotaDayPage,
	QuotaLedger,
	QuotaPoolPage,
	QuotaPurposePage,
	QuotaRatesSection,
	QuotaRunList,
} from "./quota-details.tsx";
import { cycleTime, share } from "./quota-share.ts";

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
	const reset = cycleTime(quota.cycle.resetsAt, locale);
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
	const main = quota.pools.main.daily ?? quota.pools.main;
	const reset = cycleTime(quota.cycle.resetsAt, locale);
	const others = POOL_ORDER.filter((pool) => pool !== "main" && pool !== "external" && quota.pools[pool]?.granted > 0);
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<button
				type="button"
				aria-label={t("me.quota.openPool", { pool: t("me.quota.pools.main") })}
				onClick={() => onOpenPool("main")}
				className="flex flex-col gap-[var(--spacing-2)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-4)] text-start hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]"
			>
				<span className="flex items-center justify-between text-body">
					{t(quota.pools.main.daily ? "me.quota.todayMain" : "me.quota.mainLeft")}
					<ChevronRight size={16} aria-hidden="true" className="text-[var(--color-text-tertiary)]" />
				</span>
				<span className="flex flex-wrap items-baseline justify-between gap-[var(--spacing-2)]">
					<span className="text-display font-semibold tabular-nums text-[var(--color-text-primary)]">
						{share(main.remaining, main.granted, locale)}
					</span>
					<span className="text-body tabular-nums text-[var(--color-text-secondary)]">
						{t("me.quota.usedPercent", { amount: share(main.used, main.granted, locale) })}
					</span>
				</span>
				<PoolMeter pool="main" percent={remainingPercent(main)} large />
				<span className="text-caption text-[var(--color-text-secondary)]">
					{t("me.quota.resetsAt", { date: reset })}
				</span>
				{quota.pools.main.daily?.extraRemaining ? (
					<span className="text-caption">
						{t("me.quota.extra", { amount: share(quota.pools.main.daily.extraRemaining, main.granted, locale, 4) })}
					</span>
				) : null}
			</button>
			{others.length ? (
				<ListGroup title={t("me.quota.otherBalances")}>
					{others.map((pool) => {
						const amount = quota.pools[pool].daily ?? quota.pools[pool];
						return (
							<ListRow
								key={pool}
								title={t(`me.quota.pools.${pool}`)}
								aria-label={t("me.quota.openPool", { pool: t(`me.quota.pools.${pool}`) })}
								subtitle={t(`pricing.purpose.${pool}`)}
								trailing={
									<span className="text-[var(--color-text-primary)] tabular-nums">
										{share(amount.remaining, amount.granted, locale)}
									</span>
								}
								chevron
								onClick={() => onOpenPool(pool)}
							/>
						);
					})}
				</ListGroup>
			) : null}
		</div>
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
				quota={quota.data}
				range={range}
				onRange={setRange}
				onOpenDay={(date) => open({ kind: "day", date })}
				onOpenPurpose={(purpose) => open({ kind: "purpose", purpose })}
			/>
			<ListGroup>
				<ListRow title={t("me.quota.allRuns")} chevron onClick={() => open({ kind: "runs" })} />
				<ListRow title={t("me.quota.rates")} chevron onClick={() => open({ kind: "rates" })} />
				<ListRow title={t("me.quota.ledger")} chevron onClick={() => open({ kind: "ledger" })} />
			</ListGroup>
		</div>
	);
}

function Overview({
	quota,
	range,
	onRange,
	onOpenDay,
	onOpenPurpose,
}: {
	quota: QuotaResponse;
	range: QuotaRange;
	onRange: (range: QuotaRange) => void;
	onOpenDay: (date: string) => void;
	onOpenPurpose: (purpose: UsagePurpose) => void;
}) {
	const { t } = useTranslation();
	const overview = useUsageOverview(range);
	const main = useUsageOverview(range, "main");
	return (
		<>
			<FormSection
				title={
					<span className="flex items-center justify-between gap-[var(--spacing-2)]">
						{t("me.quota.mainUsage")}
						<RangeSwitch range={range} onRange={onRange} />
					</span>
				}
			>
				{main.data ? (
					<QuotaChart overview={main.data} pool="main" quota={quota} onOpenDay={onOpenDay} />
				) : main.isError ? (
					<Button variant="link" onClick={() => void main.refetch()}>
						{t("app.retry")}
					</Button>
				) : (
					<p role="status">{t("app.loading")}</p>
				)}
			</FormSection>
			{overview.data?.byPurpose.length ? (
				<ListGroup title={t("me.quota.whereTitle")}>
					{overview.data.byPurpose.map((entry) => (
						<ListRow
							key={entry.purpose}
							title={t(`me.quota.purposes.${entry.purpose}`)}
							trailing={t("me.quota.times", { count: entry.runs })}
							chevron
							onClick={() => onOpenPurpose(entry.purpose)}
						/>
					))}
				</ListGroup>
			) : overview.isError ? (
				<Button variant="link" onClick={() => void overview.refetch()}>
					{t("app.retry")}
				</Button>
			) : null}
		</>
	);
}
