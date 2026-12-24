import type { QuotaPool, QuotaResponse, UsagePurpose, UsageRun } from "@yonder/protocol";
import { Button, EmptyState, FormSection, ListGroup, ListValue } from "@yonder/ui-components";
import {
	type UsageRunFilter,
	useConversations,
	usePerson,
	useQuota,
	useQuotaLedger,
	useUsageOverview,
	useUsageRunCalls,
	useUsageRuns,
} from "@yonder/ui-data";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
	type Activity,
	activities,
	activityName,
	chargedIncomplete,
	conversationName,
	subtotal,
} from "./quota-activity.ts";
import {
	formatExact,
	POOL_COLOR,
	PoolMeter,
	poolRule,
	QuotaChart,
	type QuotaRange,
	RangeSwitch,
	remainingPercent,
} from "./quota-chart.tsx";

export { PURPOSES } from "./quota-activity.ts";

import { chargeShare, extraMultiple, resetLabel, share } from "./quota-share.ts";

// --- Rates ---

export function QuotaRatesSection() {
	const { t } = useTranslation();
	const { data: quota } = useQuota();
	const rules = [
		[t("me.quota.platformBilling"), t("me.quota.modelBilling")],
		[t("me.quota.personalModel"), t("me.quota.personalBilling")],
		[t("me.quota.pools.tools"), t("me.quota.toolBilling")],
	] as const;
	return (
		<ListGroup footer={t(quota?.pools.main.daily ? "me.quota.dailyBilling" : "me.quota.periodBilling")}>
			{rules.map(([title, description]) => (
				<li key={title} className="px-[var(--spacing-4)] py-[var(--spacing-3)]">
					<p className="text-body font-medium">{title}</p>
					<p className="mt-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">{description}</p>
				</li>
			))}
		</ListGroup>
	);
}
// --- Ledger ---

export function QuotaLedger() {
	const { t, i18n } = useTranslation();
	const ledger = useQuotaLedger();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const entries = ledger.data?.pages.flatMap((page) => page.items) ?? [];
	return (
		<>
			<ListGroup>
				{entries.map((entry) => (
					<li
						key={entry.id}
						className="flex items-center justify-between gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-3)]"
					>
						<div className="min-w-0">
							<p className="text-body text-[var(--color-text-primary)]">
								{t(
									entry.dailyPeriod && entry.kind === "grant_monthly"
										? "me.quota.dailyGrant"
										: `me.quota.kinds.${entry.kind}`,
								)}
								{entry.pool === "legacy" ? "" : ` · ${t(`me.quota.pools.${entry.pool}`)}`}
							</p>
							<time dateTime={entry.at} className="text-caption text-[var(--color-text-tertiary)]">
								{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
									new Date(entry.at),
								)}
							</time>
						</div>
						<span className="shrink-0 text-body text-[var(--color-text-primary)]">
							{formatExact(entry.amount, locale, true)}
						</span>
					</li>
				))}
				{ledger.isLoading ? <li className="p-[var(--spacing-4)] text-caption">{t("app.loading")}</li> : null}
				{ledger.isError ? (
					<li className="px-[var(--spacing-4)]">
						<Button variant="link" onClick={() => void ledger.refetch()}>
							{t("app.retry")}
						</Button>
					</li>
				) : null}
				{!ledger.isLoading && !ledger.isError && entries.length === 0 ? (
					<EmptyState variant="inline" as="li" title={t("me.quota.ledgerEmpty")} />
				) : null}
			</ListGroup>
			{ledger.hasNextPage ? (
				<Button variant="secondary" onClick={() => void ledger.fetchNextPage()} loading={ledger.isFetchingNextPage}>
					{t("me.quota.more")}
				</Button>
			) : null}
		</>
	);
}

// --- Runs ---
export function QuotaRunList({
	denominator,
	filter,
	title,
	empty,
}: {
	filter: UsageRunFilter;
	denominator?: number | undefined;
	title?: string | undefined;
	empty?: string;
}) {
	const { t } = useTranslation();
	const runs = useUsageRuns(filter);
	const conversations = useConversations();
	const person = usePerson();
	const [open, setOpen] = useState<string | null>(null);
	const { data: quota } = useQuota();
	const rows = runs.data?.pages.flatMap((page) => page.items) ?? [];
	const items = activities(
		quota?.resetCards ? rows.filter((row) => row.pool !== "external" && row.cost > 0) : rows,
		Boolean(quota?.pools.main.daily),
	);
	return (
		<>
			<ListGroup title={title}>
				{items.map((row) => (
					<RunRow
						denominator={denominator}
						key={row.id}
						row={row}
						partial={Boolean(runs.hasNextPage || runs.data?.pages.at(-1)?.hasMore)}
						name={
							row.batch
								? t("me.quota.backgroundWork")
								: activityName(
										row.run,
										conversations.data?.items.find((c) => c.id === row.run.conversationId),
										person?.id,
										t,
									)
						}
						expanded={open === row.id}
						onToggle={() => setOpen(open === row.id ? null : row.id)}
					/>
				))}
				{runs.isLoading ? <li className="p-[var(--spacing-4)] text-caption">{t("app.loading")}</li> : null}
				{runs.isError ? (
					<li className="px-[var(--spacing-4)]">
						<Button variant="link" onClick={() => void runs.refetch()}>
							{t("app.retry")}
						</Button>
					</li>
				) : null}
				{!runs.isLoading && !runs.isError && !runs.hasNextPage && items.length === 0 ? (
					<EmptyState variant="inline" as="li" title={empty ?? t("me.quota.runsEmpty")} />
				) : null}
			</ListGroup>
			{runs.hasNextPage ? (
				<Button variant="secondary" onClick={() => void runs.fetchNextPage()} loading={runs.isFetchingNextPage}>
					{t(items.length ? "me.quota.more" : "me.quota.activityRetry")}
				</Button>
			) : null}
		</>
	);
}

function RunRow({
	denominator,
	row,
	partial,
	name,
	expanded,
	onToggle,
}: {
	row: Activity;
	denominator?: number | undefined;
	partial: boolean;
	name: string;
	expanded: boolean;
	onToggle: () => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const { run, batch } = row;
	const time = new Intl.DateTimeFormat(locale, {
		month: "numeric",
		day: "numeric",
		timeZone: "Asia/Shanghai",
		...(!batch ? ({ hour: "numeric", minute: "2-digit" } as const) : {}),
	}).format(new Date(row.day ?? run.at));
	const { data: quota } = useQuota();
	const failures = batch?.filter(chargedIncomplete).length ?? 0;
	if (quota?.resetCards && quota.pools.main.daily) {
		const cost = (batch ?? [run]).reduce((sum, item) => sum + item.cost, 0);
		const current = (batch ?? [run]).every(
			(item) =>
				Date.parse(item.at) >= Date.parse(quota.cycle.start) && Date.parse(item.at) < Date.parse(quota.cycle.resetsAt),
		);
		const details = [
			batch && partial ? t("me.quota.loadedSubtotal") : null,
			failures
				? t("me.quota.failedWork", { count: failures })
				: chargedIncomplete(run)
					? t("me.quota.unfinished")
					: null,
		].filter(Boolean);
		return (
			<li className="flex items-center gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-3)]">
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="wrap-anywhere text-body text-[var(--color-text-primary)]">{name}</span>
					<span className="text-caption text-[var(--color-text-secondary)]">
						<time dateTime={run.at}>{time}</time>
						{details.length ? ` · ${details.join(" · ")}` : ""}
					</span>
				</span>
				<span className="shrink-0 text-body tabular-nums">
					{share(cost, denominator ?? (current ? quota.pools.main.daily.granted : undefined), locale)}
				</span>
			</li>
		);
	}
	const amount = batch ? subtotal(quota, batch, locale) : run.calls === 1 ? chargeShare(quota, run, locale) : null;
	const details = [
		!batch && run.calls === 1 ? t(`me.quota.pools.${run.pool}`) : null,
		batch && partial ? t("me.quota.loadedSubtotal") : null,
		failures ? t("me.quota.failedWork", { count: failures }) : chargedIncomplete(run) ? t("me.quota.unfinished") : null,
	].filter(Boolean);
	return (
		<li>
			<button
				type="button"
				aria-expanded={expanded}
				onClick={onToggle}
				className="flex min-h-[var(--row-height)] w-full items-center gap-[var(--spacing-3)] cursor-pointer px-[var(--spacing-4)] py-[var(--spacing-3)] text-start transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]"
			>
				<span
					aria-hidden="true"
					className="h-[var(--spacing-8)] w-[3px] shrink-0 rounded-[var(--radius-full)]"
					style={{ background: run.calls === 1 ? POOL_COLOR[run.pool] : "var(--color-text-tertiary)" }}
				/>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className={`${expanded ? "break-words" : "truncate"} text-body text-[var(--color-text-primary)]`}>
						{name}
					</span>
					<span className="truncate text-caption text-[var(--color-text-tertiary)]">
						<time dateTime={run.at}>{time}</time>
						{details.length ? ` · ${details.join(" · ")}` : null}
					</span>
				</span>
				<span className="shrink-0 text-body tabular-nums text-[var(--color-text-primary)]">
					{amount ?? t("me.quota.breakdown")}
				</span>
				<ChevronDown
					size={16}
					aria-hidden="true"
					className={`shrink-0 text-[var(--color-text-tertiary)] transition-transform ${expanded ? "rotate-180" : ""}`}
				/>
			</button>
			{expanded ? (
				<div className="mx-[var(--spacing-4)] mb-[var(--spacing-3)] flex flex-col gap-[var(--spacing-1)] rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)] text-caption">
					{batch ? (
						<>
							<p>{t("me.quota.summaryCount", { count: batch.length })}</p>
							{failures > 0 ? <p>{t("me.quota.failedWork", { count: failures })}</p> : null}
							{amount === "—" ? <p>{t("me.quota.shareUnknown")}</p> : null}
						</>
					) : run.id.startsWith("qle_") ? (
						<p>{t("me.quota.toolsLedger")}</p>
					) : (
						<RunCalls run={run} />
					)}
				</div>
			) : null}
		</li>
	);
}

function RunCalls({ run }: { run: UsageRun }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const calls = useUsageRunCalls(run.id);
	const { data: quota } = useQuota();
	if (calls.isError)
		return (
			<Button variant="link" onClick={() => void calls.refetch()}>
				{t("app.retry")}
			</Button>
		);
	if (!calls.data)
		return (
			<p
				role="status"
				className="px-[var(--spacing-4)] pb-[var(--spacing-3)] text-caption text-[var(--color-text-tertiary)]"
			>
				{t("me.quota.callsLoading")}
			</p>
		);
	const parts = calls.data.items;
	const whole =
		!calls.data.hasMore &&
		parts.every((c) => c.taskId === run.id || c.id === run.id) &&
		parts.length === run.calls &&
		parts.reduce((sum, c) => sum + c.cost, 0) === run.cost;
	const pools = [...new Set(parts.map((c) => c.pool))];
	return (
		<>
			{!whole ? (
				<p>{t("me.quota.partial")}</p>
			) : (
				<>
					{pools.map((pool) => {
						const rows = parts.filter((c) => c.pool === pool);
						const amount = subtotal(quota, rows, locale);
						return (
							<p key={pool}>
								{t(`me.quota.pools.${pool}`)} · {amount === "—" ? t("me.quota.shareUnknown") : amount}
							</p>
						);
					})}
					{parts.some((c) => c.overflow) && run.overflowRate != null ? (
						<p>{t("me.quota.callOverflow", { rate: run.overflowRate })}</p>
					) : null}
					{parts.some((c) => c.kind === "tool") ? <p>{t("me.quota.toolsLedger")}</p> : null}
				</>
			)}
		</>
	);
}

// --- Sub-pages ---

export function QuotaPoolPage({
	quota,
	pool,
	range,
	onRange,
	onOpenDay,
	onOpenLedger,
}: {
	quota: QuotaResponse;
	pool: QuotaPool;
	range: QuotaRange;
	onRange: (range: QuotaRange) => void;
	onOpenDay: (date: string) => void;
	onOpenLedger?: () => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const balance = quota.pools[pool].daily ?? quota.pools[pool];
	const extra = quota.pools[pool].daily?.extraRemaining;
	const overview = useUsageOverview(range, pool);
	const conversations = useConversations();
	const person = usePerson();
	const rule = poolRule(pool, quota, t, locale);
	return (
		<div className="flex flex-col gap-[var(--spacing-6)]">
			<div className="flex flex-col gap-[var(--spacing-2)] px-[var(--spacing-1)]">
				<p className="text-display font-semibold text-[var(--color-text-primary)]">
					{share(balance.remaining, balance.granted, locale)}
				</p>
				<PoolMeter pool={pool} percent={remainingPercent(balance)} large />
				<p className="text-end text-caption tabular-nums text-[var(--color-text-tertiary)]">
					{t("me.quota.poolRemaining")} ·{" "}
					{t("me.quota.usedPercent", { amount: share(balance.used, balance.granted, locale) })}
				</p>
			</div>
			<ListGroup title={t(`pricing.purpose.${pool}`)}>
				<li className="px-[var(--spacing-4)] py-[var(--spacing-3)] text-body">{resetLabel(quota, locale, t)}</li>
				{extra ? (
					<li className="px-[var(--spacing-4)] py-[var(--spacing-2)] text-body">
						{balance.granted > 0
							? t("me.quota.extra", { amount: extraMultiple(extra, balance.granted, locale) })
							: t("me.quota.hasExtra")}
					</li>
				) : null}
				{rule ? <li className="px-[var(--spacing-4)] py-[var(--spacing-2)] text-body">{rule}</li> : null}
			</ListGroup>
			<FormSection title={t("me.quota.chartTitle")}>
				<div className="flex justify-start">
					<RangeSwitch daily={Boolean(quota.pools.main.daily)} range={range} onRange={onRange} />
				</div>
				{overview.data ? (
					<QuotaChart overview={overview.data} quota={quota} pool={pool} onOpenDay={onOpenDay} />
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
			{overview.data?.topConversations.length ? (
				<ListGroup title={t("me.quota.topConversations")}>
					{overview.data.topConversations.map((entry) => (
						<ListValue
							key={entry.conversationId}
							title={
								conversationName(
									conversations.data?.items.find((item) => item.id === entry.conversationId),
									person?.id,
								) ?? t("me.quota.purposes.chat")
							}
							value={t("me.quota.times", { count: entry.runs })}
						/>
					))}
				</ListGroup>
			) : null}
			{pool === "tools" && onOpenLedger ? (
				<Button variant="link" onClick={onOpenLedger}>
					{t("me.quota.ledger")}
				</Button>
			) : null}
			<QuotaRunList
				filter={{ pool, range }}
				title={t("me.quota.runsTitle")}
				empty={pool === "tools" ? t("me.quota.toolsLedger") : t("me.quota.runsEmpty")}
			/>
		</div>
	);
}

export function QuotaDayPage({
	date,
	pool,
	range,
}: {
	date: string;
	pool?: QuotaPool | undefined;
	range?: QuotaRange | undefined;
}) {
	const { t } = useTranslation();
	return (
		<QuotaRunList
			filter={{ date, ...(pool ? { pool } : {}), ...(range ? { range } : {}) }}
			empty={t("me.quota.dayRunsEmpty")}
		/>
	);
}

export function QuotaPurposePage({ purpose, range }: { purpose: UsagePurpose; range: QuotaRange }) {
	const { t } = useTranslation();
	const overview = useUsageOverview(range);
	const { data: quota } = useQuota();
	const entry = overview.data?.byPurpose.find((item) => item.purpose === purpose);
	return (
		<QuotaRunList
			filter={{ purpose, range }}
			title={
				entry
					? t(
							range === "cycle"
								? quota?.pools.main.daily
									? "me.quota.rangeToday"
									: "me.quota.rangeCycle"
								: "me.quota.range7d",
						) +
						" · " +
						t("me.quota.times", { count: entry.runs })
					: undefined
			}
		/>
	);
}
