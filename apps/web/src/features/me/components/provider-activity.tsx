import type { Provider } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useProviderActivity } from "@yonder/ui-data";
import { Overlay } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export function ProviderActivity({ provider }: { provider: Provider }) {
	const { t, i18n } = useTranslation();
	const [open, setOpen] = useState(false);
	const { insights, balance, usage, loaded } = useProviderActivity(provider.id, open);
	const data = insights.data;
	const funds = balance.isError || balance.isFetching ? undefined : balance.data;
	const network = (value: string) => t(value === "device" ? "models.deviceNet" : "models.cloudNet");
	const stamp = (date: string) =>
		new Date(date).toLocaleString(i18n.language, {
			month: "numeric",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});
	const scene = (name: string) => t(`models.scene.${name}`, { defaultValue: name });
	const status =
		funds?.status === "ok"
			? funds.balances.map((b) => `${b.amount} ${b.currency}`).join(" / ") || t("models.noRecords")
			: balance.isFetching
				? "…"
				: t(funds?.status === "unsupported" ? "models.unsupported" : "models.unavailable");
	const stats = data ?? usage;
	const spend = stats?.costs
		.map((c) => `${(c.source === "computed" ? "≈ " : "") + c.amount} ${c.currency}`)
		.join(" / ");
	const period = t("models.lastDays", { days: stats?.days ?? 30 });
	const summary =
		stats || loaded
			? `${period} ${spend || t("models.callCount", { calls: stats?.calls ?? 0 })}`
			: t("models.activity");
	const fallback = data?.activeFallback;
	const balanceLine = `${t("models.balanceLabel")} ${status}`;
	return (
		<>
			<button
				className="flex w-full items-center gap-[var(--spacing-1)] text-left text-caption tabular-nums text-[var(--color-accent-text)]"
				type="button"
				onClick={() => setOpen(true)}
				aria-label={`${t("models.activity")} · ${provider.name}`}
			>
				<span className="min-w-0 truncate">{summary}</span>
				<span className="shrink-0">· {funds?.status === "ok" ? balanceLine : t("models.checkBalance")}</span>
			</button>
			{open ? (
				<Overlay
					open
					onClose={() => setOpen(false)}
					title={`${provider.name} · ${t("models.activity")}`}
					mode="wide"
					mobilePresentation="tall-sheet"
					closeLabel={t("app.close")}
				>
					<div className="grid min-w-0 gap-[var(--spacing-3)] p-[var(--spacing-4)] text-body break-words">
						<div className="flex items-center justify-between gap-[var(--spacing-2)]">
							<strong>{balanceLine}</strong>
							<Button
								size="sm"
								variant="link"
								disabled={insights.isFetching || balance.isFetching}
								onClick={() => {
									void insights.refetch();
									void balance.refetch();
								}}
							>
								{t("models.refreshStats")}
							</Button>
						</div>
						{funds ? (
							<p className="text-caption text-[var(--color-text-secondary)]">
								{stamp(funds.checkedAt)} {funds.status === "ok" && !funds.available ? t("models.paidStatus") : ""}
							</p>
						) : null}
						{data ? (
							<>
								<div>
									<strong>{period}</strong> ·{" "}
									{t("models.usageSummary", { calls: data.calls, system: data.systemCalls })}
									{data.costs.map((c) => (
										<p key={c.currency + c.source}>
											{t(c.source === "computed" ? "models.estimated" : "models.measured")} · {c.amount} {c.currency}
										</p>
									))}
									{data.unknownCostCalls ? <p>{t("models.unknownCost", { count: data.unknownCostCalls })}</p> : null}
								</div>
								{fallback ? (
									<div>
										{t("models.fallbackUntil", { until: stamp(fallback.until) })} · {fallback.reason} · {fallback.model}{" "}
										→ {fallback.toProvider} {fallback.toModel ?? t("models.officialBadge")}
									</div>
								) : null}
								<Section
									title={t("models.configReferences")}
									rows={data.references.map((r) =>
										[t(`models.refKind.${r.kind}`), r.kind === "scene" ? scene(r.name) : r.name, r.model]
											.filter(Boolean)
											.join(" · "),
									)}
								/>
								<Section
									title={t("models.predicted")}
									rows={data.expected.map((e) =>
										[
											scene(e.scene),
											t("models.fallbackAttempt", { n: e.position }),
											e.model,
											network(e.transport),
										].join(" · "),
									)}
								/>
								<Section
									title={t("models.recentCalls")}
									rows={data.recent.map((c) =>
										[
											stamp(c.at),
											c.scene && scene(c.scene),
											c.model,
											c.transport && network(c.transport),
											t("models.fallbackAttempt", { n: c.fallbackIndex + 1 }),
											c.ok ? t("models.success") : c.reason || t("models.failed"),
										]
											.filter(Boolean)
											.join(" · "),
									)}
								/>
							</>
						) : (
							<p>{t(insights.isLoading ? "app.loading" : "models.unavailable")}</p>
						)}
					</div>
				</Overlay>
			) : null}
		</>
	);
}

function Section({ title, rows }: { title: string; rows: string[] }) {
	const { t } = useTranslation();
	return (
		<section>
			<strong>{title}</strong>
			{rows.length ? (
				rows.map((row, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: Immutable, identical readings can occur in the same minute.
					<p key={row + i} className="py-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">
						{row}
					</p>
				))
			) : (
				<p>{t("models.noRecords")}</p>
			)}
		</section>
	);
}
