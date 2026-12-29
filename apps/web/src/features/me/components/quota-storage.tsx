import type { QuotaResponse } from "@yonder/protocol";
import { Button, cn, ListGroup, ListRow } from "@yonder/ui-components";
import { useStorageQuota } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";
import { useCheckoutMode } from "../../../lib/payment-providers.ts";
import { canPay } from "./quota-payment.tsx";

// Membership capacity is decimal. Keep binary units for the independent file size limit.
export function cloudBytes(bytes: number, locale: string) {
	const units = ["B", "KB", "MB", "GB", "TB"];
	const index = Math.min(4, Math.max(0, Math.floor(Math.log10(Math.max(bytes, 1)) / 3)));
	return `${(bytes / 1000 ** index).toLocaleString(locale, { maximumFractionDigits: 2, roundingMode: "trunc" })} ${units[index]}`;
}

const tiers = ["free", "plus", "pro", "max"] as const;
export function CloudStorage({
	catalog,
	open,
}: {
	catalog: QuotaResponse["membership"];
	open: (page: string) => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const storage = useStorageQuota();
	const checkout = useCheckoutMode(catalog);
	const data = storage.data;
	const refresh = (
		<Button variant="link" loading={storage.isFetching} onClick={() => void storage.refetch()}>
			{t("me.quota.membership.refreshStorage")}
		</Button>
	);
	if (storage.isLoading) return <p role="status">{t("app.loading")}</p>;
	if (storage.isError || !data?.total)
		return (
			<div className="wallet-details">
				<p role="status">{t("me.quota.membership.storageUnavailable")}</p>
				{refresh}
			</div>
		);
	const { usedBytes: used, limitBytes: limit } = data.total;
	const size = (bytes: number) => cloudBytes(bytes, locale);
	const tier = catalog?.wallet?.tier;
	const live = typeof checkout === "object" || (checkout === "live" && canPay());
	const next =
		live &&
		tier &&
		tier === data.tier &&
		tiers.find(
			(id, index) =>
				index > tiers.indexOf(tier) &&
				(data.limits?.[id] ?? 0) > Math.max(limit, used) &&
				catalog?.plans.some((p) => p.id === id),
		);
	const retention = data.retention;
	const expiry = retention?.nextExpiry && Date.parse(retention.nextExpiry);
	const over = used > limit;
	const near = used >= limit * 0.9;
	const tone =
		!retention && used >= limit
			? "text-[var(--color-danger)]"
			: near
				? "text-[var(--color-warning)]"
				: "text-[var(--color-accent)]";
	const status = over ? "overStorage" : used === limit ? "fullStorage" : near ? "lowStorage" : "remainingStorage";
	return (
		<div className="wallet-details">
			<section className="grid gap-[var(--spacing-3)]">
				<div className="flex flex-wrap items-baseline justify-between gap-[var(--spacing-2)]">
					<strong className="text-h2">
						{size(used)}{" "}
						<span className="text-body font-normal text-[var(--color-text-secondary)]">/ {size(limit)}</span>
					</strong>
					{refresh}
				</div>
				<progress
					className={cn(
						"block w-full h-[var(--spacing-1)] appearance-none overflow-hidden rounded-full border-0 bg-[var(--color-border-subtle)]",
						"[&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-current [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-current",
						tone,
					)}
					aria-label={t("me.quota.membership.storage")}
					aria-valuetext={`${size(used)} / ${size(limit)}`}
					value={Math.min(used, limit)}
					max={limit}
				/>
				<p role="status" className={cn("text-body font-semibold", near && tone)}>
					{t(`me.quota.membership.${status}`, { space: size(Math.abs(limit - used)) })}
				</p>
				{retention && retention.temporaryBytes > 0 && (
					<p className="text-body">
						{t("me.quota.membership.temporarySize", { space: size(retention.temporaryBytes) })}{" "}
						{expiry && Number.isFinite(expiry)
							? t("me.quota.membership.temporaryExpiry", {
									date: new Date(expiry).toLocaleString(locale, {
										month: "short",
										day: "numeric",
										hour: "2-digit",
										minute: "2-digit",
									}),
								})
							: null}
					</p>
				)}
				{retention ? (
					<p className="text-caption text-[var(--color-text-secondary)]">
						{t("me.quota.membership.temporaryHelp", { days: retention.days })}
					</p>
				) : (
					near && (
						<p className="text-caption text-[var(--color-text-secondary)]">
							{t("me.quota.membership.preservedStorage")}
						</p>
					)
				)}
			</section>
			<ListGroup>
				<ListRow title={t("me.quota.membership.attachments")} trailing={size(data.attachments.usedBytes)} />
				<ListRow title={t("me.quota.membership.meetings")} trailing={size(data.meetings.usedBytes)} />
			</ListGroup>
			<section className="grid gap-[var(--spacing-2)]">
				<h2 className="text-h3 font-semibold">{t("me.quota.membership.manageStorage")}</h2>
				<p className="text-body">{t("me.quota.membership.storageHelp")}</p>
				<p className="text-caption text-[var(--color-text-secondary)]">
					{t(retention ? "me.quota.membership.storageRefresh" : "me.quota.membership.storageRetry")}
				</p>
			</section>
			{next && data.limits && (
				<Button variant="primary" pill block onClick={() => open(`plans-${next}`)}>
					{t("me.quota.membership.viewUpgrade", {
						tier: t(`me.quota.membership.${next}`),
						capacity: size(data.limits[next]),
					})}
				</Button>
			)}
		</div>
	);
}
