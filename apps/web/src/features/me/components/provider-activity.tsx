import type { Provider } from "@yonder/protocol";
import { Disclosure, IconButton } from "@yonder/ui-components";
import { useProviderActivity } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ArrowRightLeft, Check, Cloud, Monitor, RefreshCw, X } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

export function NetworkIcon({ channels, deviceName }: { channels: string[]; deviceName?: string | null | undefined }) {
	const { t } = useTranslation();
	const Icon = channels.length > 1 ? ArrowRightLeft : channels[0] === "device" ? Monitor : Cloud;
	const title = [
		channels.map((v) => t(v === "device" ? "models.deviceNet" : "models.cloudNet")).join(" → "),
		deviceName,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<span role="img" aria-label={title} title={title} className="shrink-0 text-[var(--color-text-tertiary)]">
			<Icon size={ICON_SIZE.sm} aria-hidden />
		</span>
	);
}

const line = "flex min-w-0 items-center gap-[var(--spacing-2)] py-[var(--spacing-1)]";
const detail = "text-caption text-[var(--color-text-secondary)]";

export function ProviderActivity({ provider }: { provider: Provider }) {
	const { t, i18n } = useTranslation();
	const { data, isFetching, isError, refetch } = useProviderActivity(provider.id);
	const time = (date: string) =>
		new Date(date).toLocaleString(i18n.language, {
			month: "numeric",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		});
	const scene = (name: string) => t(`models.scene.${name}`, { defaultValue: name });
	const fallback = data?.activeFallback;
	return (
		<div className="grid min-w-0 gap-[var(--spacing-3)] px-[var(--spacing-5)] pb-[var(--spacing-4)] text-body tabular-nums [overflow-wrap:anywhere]">
			<div>
				<div className="flex items-center gap-[var(--spacing-2)]">
					{data ? (
						<>
							<span className="min-w-[7ch] text-caption text-[var(--color-text-secondary)]">
								{t("models.lastDays", { days: data.days })}
							</span>
							<span className="flex-1">
								{data.systemCalls
									? t("models.usageSummary", { calls: data.calls, system: data.systemCalls })
									: t("models.callCount", { calls: data.calls })}
							</span>
						</>
					) : null}
					<IconButton
						size="sm"
						aria-label={t("models.refreshStats")}
						title={t("models.refreshStats")}
						disabled={isFetching}
						onClick={() => void refetch()}
					>
						<RefreshCw size={ICON_SIZE.sm} aria-hidden className={isFetching ? "animate-spin" : undefined} />
					</IconButton>
				</div>
				{isError ? (
					<p role="alert" className="text-[var(--color-danger)]">
						{t("app.loadFailed")}
					</p>
				) : null}
				{data?.costs.map((c) => (
					<div key={c.currency + c.source} className={line}>
						<span className="min-w-[7ch] text-caption text-[var(--color-text-secondary)]">
							{t(c.source === "computed" ? "models.estimated" : "models.measured")}
						</span>
						<span>
							{c.amount} {c.currency}
						</span>
					</div>
				))}
				{data?.unknownCostCalls ? (
					<p className={detail}>{t("models.unknownCost", { count: data.unknownCostCalls })}</p>
				) : null}
			</div>
			{fallback ? (
				<div>
					<p>
						{fallback.model} → {fallback.toProvider} {fallback.toModel ?? t("models.officialBadge")}
					</p>
					<p className={detail}>
						{t("models.fallbackUntil", { until: time(fallback.until) })} {fallback.reason}
					</p>
				</div>
			) : null}
			{data?.recent.length ? (
				<section>
					<h3 className={detail}>{t("models.recentCalls")}</h3>
					{data.recent.map((c, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: One run can have multiple calls at the same time.
						<div key={c.at + i}>
							<div className={line}>
								<time dateTime={c.at} className={detail}>
									{time(c.at)}
								</time>
								<span className="min-w-0 flex-1 truncate" title={c.model}>
									{c.model}
								</span>
								{c.transport ? <NetworkIcon channels={[c.transport]} /> : null}
								{c.ok ? (
									<Check
										size={ICON_SIZE.sm}
										className="shrink-0 text-[var(--color-success)]"
										role="img"
										aria-label={t("models.success")}
									/>
								) : (
									<X
										size={ICON_SIZE.sm}
										className="shrink-0 text-[var(--color-danger)]"
										role="img"
										aria-label={t("models.failed")}
									/>
								)}
							</div>
							{c.scene || c.fallbackIndex > 0 ? (
								<div className="flex gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
									{c.scene ? <span>{scene(c.scene)}</span> : null}
									{c.fallbackIndex > 0 ? <span>{t("models.switched")}</span> : null}
								</div>
							) : null}
							{!c.ok && c.reason ? <p className="text-caption text-[var(--color-danger)]">{c.reason}</p> : null}
						</div>
					))}
				</section>
			) : null}
			{data?.references.length ? (
				<ActivitySection label={t("models.configReferences")}>
					{data.references.map((r, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: Different Bots can have the same name and model. No IDs are exposed.
						<div key={r.kind + r.name + i} className={line}>
							<span className={detail}>{t(`models.refKind.${r.kind}`)}</span>
							<span className="flex-1">{r.kind === "scene" ? scene(r.name) : r.name}</span>
							<span className={detail}>{r.model}</span>
						</div>
					))}
				</ActivitySection>
			) : null}
			{data?.expected.length ? (
				<ActivitySection label={t("models.predicted")}>
					{data.expected.map((e) => (
						<div key={e.scene + e.position} className={line}>
							<span className={detail}>{scene(e.scene)}</span>
							<span className="flex-1">{e.model}</span>
							{e.position > 1 ? <span className={detail}>{t("models.backup")}</span> : null}
							<NetworkIcon channels={[e.transport]} />
						</div>
					))}
				</ActivitySection>
			) : null}
		</div>
	);
}

function ActivitySection({ label, children }: { label: string; children: ReactNode }) {
	const [expanded, setExpanded] = useState(false);
	const panel = useId();
	return (
		<section className="border-t border-[var(--color-border-subtle)]">
			<Disclosure label={label} expanded={expanded} controls={panel} onToggle={() => setExpanded(!expanded)} />
			{expanded && <div id={panel}>{children}</div>}
		</section>
	);
}
