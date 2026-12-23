import type {
	Conversation,
	QuotaPool,
	QuotaResponse,
	RateCardResponse,
	UsagePurpose,
	UsageRun,
} from "@yonder/protocol";
import { Button, EmptyState, FormSection, ListGroup, ListValue } from "@yonder/ui-components";
import {
	type UsageRunFilter,
	useConversations,
	usePerson,
	useQuota,
	useQuotaLedger,
	useQuotaRates,
	useUsageOverview,
	useUsageRunCalls,
	useUsageRuns,
} from "@yonder/ui-data";
import type { TFunction } from "i18next";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
	formatExact,
	formatTokens,
	POOL_COLOR,
	PoolMeter,
	poolRule,
	QuotaChart,
	type QuotaRange,
	RangeSwitch,
	remainingPercent,
} from "./quota-chart.tsx";
import { chargeShare, cycleTime, exampleShare, share } from "./quota-share.ts";

// --- Rates ---

export function QuotaRates({ rates }: { rates: RateCardResponse }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const { data: quota } = useQuota();
	const grant = quota?.pools.main.daily?.granted ?? quota?.pools.main.granted;
	return (
		<ListGroup title={t("me.quota.rates")} footer={t("pricing.providerNote")}>
			<li className="py-[var(--spacing-3)] text-caption text-[var(--color-text-secondary)]">
				{t("me.quota.ratesRule")}
			</li>
			{rates.items.map((item) => (
				<ListValue key={item.name} title={item.name} value={exampleShare(item, grant, locale)} />
			))}
		</ListGroup>
	);
}

export function QuotaRatesSection() {
	const { t } = useTranslation();
	const rates = useQuotaRates();
	if (!rates.data) return rates.isError ? <p className="text-caption">{t("me.quota.ratesFailed")}</p> : null;
	return <QuotaRates rates={rates.data} />;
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
						className="flex items-center justify-between gap-[var(--spacing-3)] border-b border-dashed border-[var(--color-border)] px-[var(--spacing-1)] py-[var(--spacing-3)] last:border-b-0"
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
					<li className="px-[var(--spacing-1)]">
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

function conversationName(conversation: Conversation | undefined, personId: string | undefined): string | null {
	if (!conversation) return null;
	if (conversation.title) return conversation.title;
	const others = conversation.members.filter((member) => member.memberId !== personId);
	return others.map((member) => member.displayName).join("、") || null;
}

function runName(run: UsageRun, conversations: Conversation[] | undefined, personId: string | undefined, t: TFunction) {
	const chat = conversationName(
		conversations?.find((item) => item.id === run.conversationId),
		personId,
	);
	return run.title || chat || t(`me.quota.purposes.${run.purpose}`);
}

export function QuotaRunList({
	filter,
	title,
	empty,
}: {
	filter: UsageRunFilter;
	title?: string | undefined;
	empty?: string;
}) {
	const { t } = useTranslation();
	const runs = useUsageRuns(filter);
	const conversations = useConversations();
	const person = usePerson();
	const [open, setOpen] = useState<string | null>(null);
	const items = runs.data?.pages.flatMap((page) => page.items) ?? [];
	return (
		<>
			<ListGroup title={title}>
				{items.map((run) => (
					<RunRow
						key={run.id}
						run={run}
						name={runName(run, conversations.data?.items, person?.id, t)}
						expanded={open === run.id}
						onToggle={() => setOpen(open === run.id ? null : run.id)}
					/>
				))}
				{runs.isLoading ? <li className="p-[var(--spacing-4)] text-caption">{t("app.loading")}</li> : null}
				{runs.isError ? (
					<li className="px-[var(--spacing-1)]">
						<Button variant="link" onClick={() => void runs.refetch()}>
							{t("app.retry")}
						</Button>
					</li>
				) : null}
				{!runs.isLoading && !runs.isError && items.length === 0 ? (
					<EmptyState variant="inline" as="li" title={empty ?? t("me.quota.runsEmpty")} />
				) : null}
			</ListGroup>
			{runs.hasNextPage ? (
				<Button variant="secondary" onClick={() => void runs.fetchNextPage()} loading={runs.isFetchingNextPage}>
					{t("me.quota.more")}
				</Button>
			) : null}
		</>
	);
}

function RunRow({
	run,
	name,
	expanded,
	onToggle,
}: {
	run: UsageRun;
	name: string;
	expanded: boolean;
	onToggle: () => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const time = new Intl.DateTimeFormat(locale, {
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	}).format(new Date(run.at));
	const { data: quota } = useQuota();
	const single = run.calls === 1;
	const details = [
		t(`me.quota.pools.${run.pool}`),
		run.overflowRate !== null ? t("me.quota.callOverflow", { rate: run.overflowRate }) : null,
		t("me.quota.callCount", { count: run.calls }),
		run.ok ? null : t("me.quota.callFailed"),
	].filter(Boolean);
	return (
		<li className="border-b border-dashed border-[var(--color-border)] last:border-b-0">
			<button
				type="button"
				aria-expanded={expanded}
				onClick={onToggle}
				className="flex min-h-[var(--row-height)] w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-control-sm)] px-[var(--spacing-1)] py-[var(--spacing-2)] text-start hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]"
			>
				<span
					aria-hidden="true"
					className="h-[var(--spacing-8)] w-[3px] shrink-0 rounded-[var(--radius-full)]"
					style={{ background: POOL_COLOR[run.pool] }}
				/>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate text-body text-[var(--color-text-primary)]">{name}</span>
					<span className="truncate text-caption text-[var(--color-text-tertiary)]">
						<time dateTime={run.at}>{time}</time> · {details.join(" · ")}
					</span>
				</span>
				<span className="shrink-0 text-body tabular-nums text-[var(--color-text-primary)]">
					{single ? chargeShare(quota, run, locale) : t("me.quota.breakdown")}
				</span>
				<ChevronDown
					size={16}
					aria-hidden="true"
					className={`shrink-0 text-[var(--color-text-tertiary)] transition-transform ${expanded ? "rotate-180" : ""}`}
				/>
			</button>
			{expanded ? <RunCalls run={run} /> : null}
		</li>
	);
}

function RunCalls({ run }: { run: UsageRun }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const calls = useUsageRunCalls(run.id);
	const { data: quota } = useQuota();
	const tokens = (value: number | null) => (value === null ? t("me.quota.unknownUsage") : formatTokens(value, locale));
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
		parts.length === run.calls &&
		parts.every((c) => c.pool === run.pool && chargeShare(quota, c, locale) !== "—") &&
		parts.reduce((sum, c) => sum + c.cost, 0) === run.cost;
	return (
		<ul className="mx-[var(--spacing-1)] mb-[var(--spacing-3)] flex flex-col gap-[var(--spacing-2)] rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)]">
			{run.calls > 1 ? (
				<li className="text-caption font-medium">
					{whole
						? t("me.quota.taskShare", {
								pool: t(`me.quota.pools.${run.pool}`),
								amount: chargeShare(quota, run, locale),
							})
						: t("me.quota.separateCalls")}
				</li>
			) : null}
			{parts.map((call) => (
				<li key={call.id} className="flex items-start justify-between gap-[var(--spacing-3)] text-caption">
					<div className="min-w-0 text-[var(--color-text-secondary)]">
						<p className="break-words text-[var(--color-text-primary)]">
							{call.model}
							{call.ok ? "" : ` · ${t("me.quota.callFailed")}`}
						</p>
						<p>{t(`me.quota.pools.${call.pool}`)}</p>
						{call.kind !== "tool" ? (
							<>
								<p>
									{t("me.quota.callTokens", { input: tokens(call.inputTokens), output: tokens(call.outputTokens) })}
								</p>
								<p>
									{t("me.quota.callCache", {
										write: tokens(call.cacheWriteTokens),
										read: tokens(call.cacheReadTokens),
									})}
								</p>
							</>
						) : null}
					</div>
					<span className="shrink-0 text-[var(--color-text-primary)]">{chargeShare(quota, call, locale)}</span>
				</li>
			))}
		</ul>
	);
}

// --- Sub-pages ---

export function QuotaPoolPage({
	quota,
	pool,
	range,
	onRange,
	onOpenDay,
}: {
	quota: QuotaResponse;
	pool: QuotaPool;
	range: QuotaRange;
	onRange: (range: QuotaRange) => void;
	onOpenDay: (date: string) => void;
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
				<li className="py-[var(--spacing-3)] text-body">
					{t("me.quota.resetsAt", { date: cycleTime(quota.cycle.resetsAt, locale) })}
				</li>
				{extra ? (
					<li className="py-[var(--spacing-2)] text-body">
						{t("me.quota.extra", { amount: share(extra, balance.granted, locale, 4) })}
					</li>
				) : null}
				{rule ? <li className="py-[var(--spacing-2)] text-body">{rule}</li> : null}
			</ListGroup>
			<FormSection
				title={
					<span className="flex items-center justify-between gap-[var(--spacing-3)]">
						{t("me.quota.chartTitle")}
						<RangeSwitch range={range} onRange={onRange} />
					</span>
				}
			>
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
								) ?? t("me.quota.untitledConversation")
							}
							value={t("me.quota.times", { count: entry.runs })}
						/>
					))}
				</ListGroup>
			) : null}
			<QuotaRunList filter={{ pool }} title={t("me.quota.runsTitle")} />
		</div>
	);
}

export function QuotaDayPage({ date }: { date: string }) {
	const { t } = useTranslation();
	return <QuotaRunList filter={{ date }} empty={t("me.quota.dayRunsEmpty")} />;
}

export function QuotaPurposePage({ purpose, range }: { purpose: UsagePurpose; range: QuotaRange }) {
	const { t } = useTranslation();
	const overview = useUsageOverview(range);
	const entry = overview.data?.byPurpose.find((item) => item.purpose === purpose);
	return (
		<QuotaRunList
			filter={{ purpose }}
			title={
				entry
					? t(range === "cycle" ? "me.quota.rangeCycle" : "me.quota.range7d") +
						" · " +
						t("me.quota.times", { count: entry.runs })
					: undefined
			}
		/>
	);
}
