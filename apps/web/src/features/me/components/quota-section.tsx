import type { QuotaPool, QuotaResponse, UsagePurpose } from "@yonder/protocol";
import { Button, FormSection, ListGroup, ListRow, ListValue } from "@yonder/ui-components";
import { useQuota, useUsageOverview } from "@yonder/ui-data";
import type { TFunction } from "i18next";
import { ChartColumn, ChevronRight, UserRoundPlus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { InviteSection } from "./invite-section.tsx";
import {
	formatDay,
	POOL_ORDER,
	PoolMeter,
	QuotaChart,
	type QuotaRange,
	RangeSwitch,
	remainingPercent,
} from "./quota-chart.tsx";
import { CardsPage, DailyHome, DailyRules, dailyQuota } from "./quota-daily.tsx";
import {
	PURPOSES,
	QuotaDayPage,
	QuotaLedger,
	QuotaPoolPage,
	QuotaPurposePage,
	QuotaRatesSection,
	QuotaRunList,
} from "./quota-details.tsx";
import { PointHistory } from "./quota-history.tsx";
import { QuotaMembership } from "./quota-membership.tsx";
import { cycleTime, extraMultiple, resetLabel, share } from "./quota-share.ts";
import { CloudStorage } from "./quota-storage.tsx";
import { PointsWallet, TopUpPage } from "./quota-wallet.tsx";
// --- Chat low-quota banner ---

export interface QuotaLowBannerProps {
	quota: QuotaResponse;
	onOpenInvite: () => void;
	onOpenUsage: () => void;
}

export function exhaustedPools(quota: QuotaResponse): QuotaPool[] {
	if (quota.pools.main.remaining <= 0) return ["main"];
	if (dailyQuota(quota)) return [];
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
	if (dailyQuota(quota))
		return (
			<section
				role="status"
				className="flex flex-wrap items-center justify-center gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]"
			>
				<span>{quota.membership?.wallet ? t("me.quota.membership.empty") : resetLabel(quota, locale, t)}</span>
				<Button size="sm" variant="link" onClick={onOpenUsage}>
					{t("me.quota.restoreAction")}
				</Button>
			</section>
		);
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
					<UserRoundPlus size={16} aria-hidden="true" />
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
	const reset = resetLabel(quota, locale, t);
	const others = POOL_ORDER.filter((pool) => pool !== "main" && pool !== "external" && quota.pools[pool]?.granted > 0);
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<button
				type="button"
				aria-label={t("me.quota.openPool", { pool: t("me.quota.pools.main") })}
				onClick={() => onOpenPool("main")}
				className="flex flex-col gap-[var(--spacing-2)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-4)] text-start hover:bg-[var(--color-bg-hover)]"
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
				<span className="text-balance text-caption text-[var(--color-text-secondary)]">{reset}</span>
				{quota.pools.main.daily?.extraRemaining && main.granted > 0 ? (
					<span className="text-caption">
						{t("me.quota.extra", {
							amount: extraMultiple(quota.pools.main.daily.extraRemaining, main.granted, locale),
						})}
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
	| {
			kind:
				| "plans"
				| "topup"
				| "storage"
				| "plans-plus"
				| "plans-pro"
				| "plans-max"
				| "details"
				| "history"
				| "cards"
				| "rules"
				| "invite";
	  }
	| { kind: "pool"; pool: QuotaPool }
	| { kind: "day"; date: string; pool?: QuotaPool; range?: QuotaRange }
	| { kind: "purpose"; purpose: UsagePurpose }
	| { kind: "runs" }
	| { kind: "ledger" }
	| { kind: "rates" };

export function parseQuotaPage(page: string | null): QuotaPage | null {
	if (!page) return null;
	if (page.endsWith("-7d") && (page.startsWith("pool-") || page.startsWith("purpose-"))) page = page.slice(0, -3);
	if (
		page === "plans" ||
		page === "topup" ||
		page === "storage" ||
		page === "plans-plus" ||
		page === "plans-pro" ||
		page === "plans-max" ||
		page === "details" ||
		page === "history" ||
		page === "cards" ||
		page === "rules" ||
		page === "invite"
	)
		return { kind: page };
	if (page === "runs" || page === "ledger" || page === "rates") return { kind: page };
	const [kind, value = ""] = [page.slice(0, page.indexOf("-")), page.slice(page.indexOf("-") + 1)];
	if (kind === "pool" && (POOL_ORDER as readonly string[]).includes(value)) return { kind, pool: value as QuotaPool };
	if (kind === "day") {
		const match = /^(\d{4}-\d{2}-\d{2})(?:-([a-z]+)-(cycle|7d))?$/.exec(value);
		if (!match?.[1]) return null;
		const date = match[1];
		const [, , pool, range] = match;
		if (!pool) return { kind, date };
		if (!(POOL_ORDER as readonly string[]).includes(pool)) return null;
		return { kind, date, pool: pool as QuotaPool, range: range === "7d" ? "7d" : "cycle" };
	}
	if (kind === "purpose" && (PURPOSES as readonly string[]).includes(value))
		return { kind, purpose: value as UsagePurpose };
	return null;
}

export function quotaPagePath(page: QuotaPage): string {
	switch (page.kind) {
		case "pool":
			return `pool-${page.pool}`;
		case "day":
			return `day-${page.date}${page.pool ? `-${page.pool}-${page.range ?? "cycle"}` : ""}`;
		case "purpose":
			return `purpose-${page.purpose}`;
		default:
			return page.kind;
	}
}

export function quotaPageTitle(page: QuotaPage, t: TFunction, locale: string): string {
	switch (page.kind) {
		case "topup":
			return t("me.quota.membership.addPoints");
		case "storage":
			return t("me.quota.membership.storage");
		case "plans-plus":
		case "plans-pro":
		case "plans-max":
		case "plans":
			return t("me.quota.membership.center");
		case "details":
			return t("me.quota.membership.breakdown");
		case "cards":
		case "rules":
		case "history":
			return t(`me.quota.${page.kind}`);
		case "invite":
			return t("inviteExperience.title");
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
	frame = (body) => body,
}: {
	page?: string | null;
	onOpenPage?: (page: string) => void;
	checkoutEntry?: ReactNode;
	frame?: (body: ReactNode) => ReactNode;
}) {
	const quota = useQuota();
	const plans = page === "plans" || page === "plans-plus" || page === "plans-pro" || page === "plans-max";
	if ((!page || plans) && quota.data && dailyQuota(quota.data) && quota.data.membership?.plans.length) {
		if (plans && quota.data.membership.wallet)
			return <QuotaMembership initialPlan={page?.split("-")[1]} catalog={quota.data.membership} onOpen={onOpenPage} />;
		return <DailyHome quota={quota.data} open={onOpenPage} />;
	}
	return frame(<QuotaContent quota={quota} page={page} onOpenPage={onOpenPage} checkoutEntry={checkoutEntry} />);
}
function QuotaContent({
	quota,
	page,
	onOpenPage,
	checkoutEntry,
}: {
	quota: ReturnType<typeof useQuota>;
	page: string | null;
	onOpenPage: (page: string) => void;
	checkoutEntry: ReactNode;
}) {
	const { t } = useTranslation();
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
	if (sub?.kind === "topup") return <TopUpPage catalog={quota.data.membership} onDone={() => onOpenPage("")} />;
	if (sub?.kind === "storage") return <CloudStorage catalog={quota.data.membership} open={onOpenPage} />;
	if (dailyQuota(quota.data)) {
		switch (sub?.kind) {
			case "details": {
				const wallet = quota.data.membership?.wallet;
				if (!wallet) return <DailyHome quota={quota.data} open={onOpenPage} />;
				return (
					<PointsWallet wallet={wallet} dailyPoints={wallet.daily?.granted} onHistory={() => onOpenPage("history")} />
				);
			}
			case "history":
				if (quota.data.membership?.wallet) return <PointHistory />;
				return (
					<div className="flex flex-col gap-[var(--spacing-4)]">
						<RangeSwitch daily range={range} onRange={setRange} />
						{range === "7d" ? (
							<DailyChart quota={quota.data} onOpenDay={(date) => open({ kind: "day", date })} />
						) : (
							<QuotaRunList
								filter={{ range }}
								title={t("me.quota.activityCost")}
								denominator={quota.data.pools.main.daily?.granted}
							/>
						)}
					</div>
				);
			case "day":
				if (!sub.pool) return <DailyChart quota={quota.data} day={sub.date} onOpenDay={() => {}} />;
				break;
			case "cards":
				return <CardsPage quota={quota.data} open={onOpenPage} />;
			case "invite":
				return <InviteSection />;
			case "rules":
			case "rates":
				return <DailyRules quota={quota.data} />;
			case undefined:
				return <DailyHome quota={quota.data} open={onOpenPage} />;
		}
	}
	switch (sub?.kind) {
		case "pool":
			return (
				<QuotaPoolPage
					quota={quota.data}
					pool={sub.pool}
					onOpenLedger={() => open({ kind: "ledger" })}
					range={range}
					onRange={setRange}
					onOpenDay={(date) => open({ kind: "day", date, pool: sub.pool, range })}
				/>
			);
		case "day":
			return <QuotaDayPage {...sub} />;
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
				onOpenDay={(date) => open({ kind: "day", date, pool: "main", range })}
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
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const overview = useUsageOverview(range);
	const main = useUsageOverview(range, "main");
	const purposes = overview.isPlaceholderData ? [] : (overview.data?.byPurpose ?? []);
	const total = overview.data?.totals.cost;
	const unknown = purposes.filter((entry) => !PURPOSES.includes(entry.purpose));
	return (
		<>
			<FormSection title={t("me.quota.mainUsage")}>
				<RangeSwitch daily={Boolean(quota.pools.main.daily)} range={range} onRange={onRange} />
				{main.data && !main.isPlaceholderData ? (
					<QuotaChart overview={main.data} pool="main" quota={quota} onOpenDay={onOpenDay} />
				) : main.isError ? (
					<Button variant="link" onClick={() => void main.refetch()}>
						{t("app.retry")}
					</Button>
				) : (
					<p role="status">{t("app.loading")}</p>
				)}
			</FormSection>
			{purposes.length ? (
				<ListGroup
					title={
						<span className="flex flex-wrap justify-between gap-[var(--spacing-1)]">
							{t("me.quota.whereTitle")}{" "}
							<span>{t(range === "cycle" ? "me.quota.shareCycle" : "me.quota.shareWeek")}</span>
						</span>
					}
				>
					{purposes
						.filter((entry) => PURPOSES.includes(entry.purpose))
						.map((entry) => (
							<ListRow
								key={entry.purpose}
								title={t(`me.quota.purposes.${entry.purpose}`)}
								trailing={share(entry.cost, total, locale)}
								chevron
								onClick={() => onOpenPurpose(entry.purpose)}
							/>
						))}
					{unknown.length > 0 ? (
						<ListValue
							title={t("me.quota.unclassifiedUsage")}
							value={share(
								unknown.reduce((sum, entry) => sum + entry.cost, 0),
								total,
								locale,
							)}
						/>
					) : null}
				</ListGroup>
			) : overview.isError ? (
				<Button variant="link" onClick={() => void overview.refetch()}>
					{t("app.retry")}
				</Button>
			) : null}
		</>
	);
}

function DailyChart({
	quota,
	onOpenDay,
	day,
}: {
	quota: QuotaResponse;
	onOpenDay: (date: string) => void;
	day?: string;
}) {
	const { t } = useTranslation();
	const week = useUsageOverview("7d");
	if (week.isError)
		return (
			<Button variant="link" onClick={() => void week.refetch()}>
				{t("app.retry")}
			</Button>
		);
	if (!week.data || week.isPlaceholderData) return <p role="status">{t("app.loading")}</p>;
	const total = week.data.daily
		.filter((d) => !day || d.date === day)
		.reduce((sum, d) => sum + d.cost.main + d.cost.tools + d.cost.background + d.cost.coding, 0);
	return (
		<>
			{!day ? <QuotaChart overview={week.data} pool="main" quota={quota} onOpenDay={onOpenDay} /> : null}
			<QuotaRunList
				filter={{ range: "7d", ...(day ? { date: day } : {}) }}
				denominator={total}
				title={t(day ? "me.quota.spendShare" : "me.quota.shareWeek")}
			/>
		</>
	);
}
