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
	useQuotaConfig,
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
	formatQuota,
	formatTokens,
	POOL_COLOR,
	PoolMeter,
	poolRule,
	QuotaChart,
	QuotaNumber,
	type QuotaRange,
	RangeSwitch,
	remainingPercent,
} from "./quota-chart.tsx";

// --- Rates ---

export function QuotaRates({ rates }: { rates: RateCardResponse }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const format = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(value);
	return (
		<ListGroup title={t("me.quota.rates")} footer={t("me.quota.ratesRule", { baseline: rates.baseline })}>
			<li className="grid grid-cols-[1fr_repeat(4,minmax(0,3.5rem))] gap-[var(--spacing-2)] border-b border-[var(--color-border-subtle)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)]">
				<span>{t("me.quota.rateModel")}</span>
				<span className="text-end">{t("me.quota.rateInput")}</span>
				<span className="text-end">{t("me.quota.rateOutput")}</span>
				<span className="text-end">{t("me.quota.rateCacheWrite")}</span>
				<span className="text-end">{t("me.quota.rateCacheRead")}</span>
			</li>
			{rates.items.map((item) => (
				<li
					key={item.name}
					className="grid grid-cols-[1fr_repeat(4,minmax(0,3.5rem))] gap-[var(--spacing-2)] border-b border-[var(--color-border-subtle)] px-[var(--spacing-4)] py-[var(--spacing-3)] text-body text-[var(--color-text-primary)] last:border-0"
				>
					<span className="min-w-0 break-words">
						{item.name}
						<span className="block text-caption text-[var(--color-text-tertiary)]">
							{t("me.quota.rateMultiple", { multiple: format(item.multiple), baseline: rates.baseline })}
						</span>
					</span>
					<span className="text-end tabular-nums">{format(item.input)}</span>
					<span className="text-end tabular-nums">{format(item.output)}</span>
					<span className="text-end tabular-nums">{format(item.cacheWrite)}</span>
					<span className="text-end tabular-nums">{format(item.cacheRead)}</span>
				</li>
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
								{t(`me.quota.kinds.${entry.kind}`)}
								{entry.pool === "legacy" ? "" : ` · ${t(`me.quota.pools.${entry.pool}`)}`}
							</p>
							<time dateTime={entry.at} className="text-caption text-[var(--color-text-tertiary)]">
								{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
									new Date(entry.at),
								)}
							</time>
						</div>
						<span className="shrink-0 text-body text-[var(--color-text-primary)]">
							<QuotaNumber value={entry.amount} locale={locale} signed />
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

export function QuotaRunList({ filter, title, empty }: { filter: UsageRunFilter; title?: string; empty?: string }) {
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
					{run.usageKnown || run.cost ? formatQuota(-run.cost, locale, true) : t("me.quota.unknownUsage")}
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
	return (
		<ul className="mx-[var(--spacing-1)] mb-[var(--spacing-3)] flex flex-col gap-[var(--spacing-2)] rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)]">
			{calls.data.items.map((call) => (
				<li key={call.id} className="flex items-start justify-between gap-[var(--spacing-3)] text-caption">
					<div className="min-w-0 text-[var(--color-text-secondary)]">
						<p className="break-words text-[var(--color-text-primary)]">
							{call.model}
							{call.ok ? "" : ` · ${t("me.quota.callFailed")}`}
						</p>
						<p>{t("me.quota.callTokens", { input: tokens(call.inputTokens), output: tokens(call.outputTokens) })}</p>
						<p>
							{t("me.quota.callCache", { write: tokens(call.cacheWriteTokens), read: tokens(call.cacheReadTokens) })}
						</p>
					</div>
					<span className="shrink-0 text-[var(--color-text-primary)]">
						{call.usageKnown ? <QuotaNumber value={-call.cost} locale={locale} signed /> : t("me.quota.unknownUsage")}
					</span>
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
	const balance = quota.pools[pool];
	const config = useQuotaConfig(quota.configVersion);
	const overview = useUsageOverview(range, pool);
	const conversations = useConversations();
	const person = usePerson();
	const rule = poolRule(pool, quota, t);
	const monthly = config.data?.monthly[pool];
	return (
		<div className="flex flex-col gap-[var(--spacing-6)]">
			<div className="flex flex-col gap-[var(--spacing-2)] px-[var(--spacing-1)]">
				<p className="text-display font-semibold text-[var(--color-text-primary)]">
					{formatQuota(balance.remaining, locale)}
				</p>
				<PoolMeter pool={pool} percent={remainingPercent(balance)} large />
				<p className="text-end text-caption tabular-nums text-[var(--color-text-tertiary)]">
					{t("me.quota.remainingPercent", { percent: Math.round(remainingPercent(balance)) })}
				</p>
			</div>
			<ListGroup title={t("me.quota.poolFacts")}>
				<ListValue title={t("me.quota.poolGranted")} value={<QuotaNumber value={balance.granted} locale={locale} />} />
				<ListValue title={t("me.quota.poolUsed")} value={<QuotaNumber value={balance.used} locale={locale} />} />
				{monthly !== undefined ? (
					<ListValue title={t("me.quota.poolRefill")} value={formatQuota(monthly, locale)} />
				) : null}
				{rule ? <ListValue title={t("me.quota.poolWhenEmpty")} value={rule} /> : null}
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
					<QuotaChart overview={overview.data} pools={[pool]} onOpenDay={onOpenDay} />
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
							value={formatQuota(entry.cost, locale)}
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
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const overview = useUsageOverview(range);
	const entry = overview.data?.byPurpose.find((item) => item.purpose === purpose);
	return (
		<div className="flex flex-col gap-[var(--spacing-6)]">
			{entry ? (
				<p className="px-[var(--spacing-1)] text-body text-[var(--color-text-secondary)]">
					{t(range === "cycle" ? "me.quota.rangeCycle" : "me.quota.range7d")} ·{" "}
					<span className="text-h2 font-semibold text-[var(--color-text-primary)]">
						{formatQuota(entry.cost, locale)}
					</span>{" "}
					· {t("me.quota.times", { count: entry.runs })}
				</p>
			) : null}
			<QuotaRunList filter={{ purpose }} />
		</div>
	);
}
