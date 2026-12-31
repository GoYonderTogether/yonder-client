import type { LedgerEntry } from "@yonder/protocol";
import { Button, EmptyState, Segmented } from "@yonder/ui-components";
import { useConversations, usePerson, useQuotaLedger, useUsageRuns } from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { ChevronDown } from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { activities, activityName, chargedIncomplete, PURPOSES } from "./quota-activity.ts";
import { formatPoints } from "./quota-points.ts";

function credit(entry: LedgerEntry) {
	if (entry.pool !== "main" || entry.amount <= 0 || entry.kind === "consume" || entry.kind === "expire") return null;
	const label =
		entry.kind === "adjust" && entry.note === "充值点数"
			? "me.quota.membership.purchased"
			: entry.kind === "adjust" && entry.note === "会员点数"
				? "me.quota.membership.membership"
				: entry.kind === "grant_monthly" && entry.dailyPeriod
					? "me.quota.membership.dailyGrant"
					: `me.quota.kinds.${entry.kind}`;
	// Ledger amounts are fixed-point integers. Usage runs already carry decimal points.
	return { key: `credit-${entry.id}`, at: entry.at, points: entry.amount / 10_000, label };
}
export function HistoryFilter({
	compact,
	value,
	onChange,
}: {
	compact?: boolean;
	value: string;
	onChange: (value: string) => void;
}) {
	const { t } = useTranslation();
	return (
		<Segmented
			size={compact ? "sm" : "lg"}
			aria-label={t("me.quota.history")}
			options={["all", "spent", "received"].map((value) => ({ value, label: t(`me.quota.membership.${value}`) }))}
			value={value}
			onChange={onChange}
		/>
	);
}
export function PointHistory({
	desktop = false,
	filter: controlled,
	onChange,
}: {
	desktop?: boolean;
	filter?: string;
	onChange?: (value: string) => void;
}) {
	const { t, i18n } = useTranslation();
	const [local, setLocal] = useState("all");
	const filter = controlled ?? local;
	const setFilter = onChange ?? setLocal;
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
	const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
	const clock = new Intl.DateTimeFormat(locale, { timeStyle: "short", hourCycle: "h23" });
	const runs = useUsageRuns();
	const ledger = useQuotaLedger();
	const conversations = useConversations();
	const person = usePerson();
	const charges = activities(
		runs.data?.pages.flatMap((page) => page.items).filter((run) => run.pool !== "external" && run.cost > 0) ?? [],
		true,
	);
	const rows =
		filter === "received"
			? []
			: charges.map(({ run, batch, id }) => {
					const lines = batch ?? [run];
					const points = lines.every((item) => item.points !== undefined)
						? -lines.reduce((total, item) => total + (item.points ?? 0), 0)
						: undefined;
					const name = batch
						? t("me.quota.backgroundWork")
						: activityName(
								run,
								conversations.data?.items.find((c) => c.id === run.conversationId),
								person?.id,
								t,
							);
					const failures = lines.filter(chargedIncomplete).length;
					const description = [
						batch
							? t("me.quota.times", { count: lines.length })
							: t(`me.quota.purposes.${PURPOSES.includes(run.purpose) ? run.purpose : "other"}`),
						batch && (runs.hasNextPage || runs.data?.pages.at(-1)?.hasMore) ? t("me.quota.loadedSubtotal") : null,
						failures ? t("me.quota.failedWork", { count: failures }) : null,
					]
						.filter(Boolean)
						.join(" · ");
					return { key: `cost-${id}`, at: run.at, points, name, description };
				});
	if (filter !== "spent") {
		for (const entry of ledger.data?.pages.flatMap((page) => page.items) ?? []) {
			const item = credit(entry);
			if (!item) continue;
			rows.push({
				...item,
				name: t(item.label),
				description: t(
					item.label === "me.quota.membership.purchased"
						? "me.quota.membership.topupTerms"
						: item.label === "me.quota.membership.dailyGrant"
							? "me.quota.membership.dailyHint"
							: "me.quota.membership.grants",
				),
			});
		}
	}
	rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
	const sources = filter === "spent" ? [runs] : filter === "received" ? [ledger] : [runs, ledger];
	const loading = sources.some((source) => source.isLoading);
	const failed = sources.some((source) => source.isError);
	const more = sources.some((source) => source.hasNextPage);
	return (
		<div className="wallet-details" data-history-desktop={desktop || undefined}>
			{!desktop && <HistoryFilter value={filter} onChange={setFilter} />}
			<div className="wallet-history">
				{rows.map((row, index) => {
					const at = new Date(row.at);
					const previous = rows[index - 1];
					return (
						<Fragment key={row.key}>
							{desktop && (!previous || day.format(at) !== day.format(new Date(previous.at))) && (
								<div className="wallet-day">
									<strong>{day.format(at)}</strong>
									<span>{t("me.quota.membership.pointChange")}</span>
								</div>
							)}
							<details>
								<summary>
									{desktop && <time dateTime={row.at}>{clock.format(at)}</time>}
									<span>
										{row.name}
										{!desktop && <time dateTime={row.at}>{date.format(at)}</time>}
									</span>
									<strong className={row.points !== undefined && row.points > 0 ? "text-[var(--color-success)]" : ""}>
										{row.points === undefined
											? "—"
											: t("me.quota.membership.points", {
													points: formatPoints(row.points, locale, true),
												})}
									</strong>
									<ChevronDown aria-hidden size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} />
								</summary>
								<p>{row.description}</p>
							</details>
						</Fragment>
					);
				})}
			</div>
			{loading && <p role="status">{t("app.loading")}</p>}
			{failed && (
				<Button
					variant="link"
					onClick={() => {
						for (const source of sources)
							if (source.isError) void (source.isFetchNextPageError ? source.fetchNextPage() : source.refetch());
					}}
				>
					{t("app.retry")}
				</Button>
			)}
			{!loading && !failed && !more && !rows.length && <EmptyState variant="inline" title={t("me.quota.runsEmpty")} />}
			{!failed && more && (
				<Button
					variant="secondary"
					loading={sources.some((s) => s.isFetchingNextPage)}
					onClick={() => {
						for (const source of sources) if (source.hasNextPage) void source.fetchNextPage();
					}}
				>
					{t(rows.length ? "me.quota.more" : "me.quota.activityRetry")}
				</Button>
			)}
		</div>
	);
}
