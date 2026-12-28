import { ApiError, formatStorageBytes } from "@yonder/api-client";
import type { QuotaResponse } from "@yonder/protocol";
import { Button, ListGroup, ListRow, TextField } from "@yonder/ui-components";
import { usePointsCheckout, useStorageQuota } from "@yonder/ui-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { canPay, LiveCheckout } from "./quota-payment.tsx";
import { cycleTime } from "./quota-share.ts";

type Wallet = NonNullable<NonNullable<QuotaResponse["membership"]>["wallet"]>;
type PaidPlan = Exclude<Wallet["tier"], "free">;

type Props = {
	plan?: PaidPlan;
	dailyPoints?: number | undefined;
	checkout?: NonNullable<QuotaResponse["membership"]>["checkout"];
};
export function PointsCheckout(props: Props) {
	const { t } = useTranslation();
	if (props.checkout === "disabled" || (props.checkout === "alipay" && !canPay()))
		return <p className="text-caption">{t("me.quota.membership.unavailable")}</p>;
	return props.checkout === "alipay" ? <LiveCheckout plan={props.plan} /> : <PreviewCheckout {...props} />;
}
function PreviewCheckout({ plan, dailyPoints }: Props) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const [amount, setAmount] = useState("");
	const { quote, order } = usePointsCheckout();
	const [key, setKey] = useState("");
	const valid = /^[1-9]\d{0,3}$/.test(amount);
	const selection = plan ? { plan } : { yuan: Number(amount) };
	const busy = order.isPending || quote.isPending;
	const price = order.data ?? quote.data;
	const conflict = order.error instanceof ApiError && order.error.status === 409;
	const tierConflict = conflict && order.error instanceof ApiError && order.error.details?.reason === "membership_tier";
	const disabled = busy || (!plan && !valid);
	function next() {
		if (disabled || order.data) return;
		if (quote.data) {
			order.mutate({ ...selection, requestKey: key });
		} else {
			setKey(crypto.randomUUID());
			quote.mutate(selection);
		}
	}
	return (
		<>
			{!plan && (
				<TextField
					label={t("me.quota.membership.yuan")}
					value={amount}
					autoComplete="off"
					inputMode="numeric"
					disabled={busy || Boolean(order.data)}
					placeholder={t("me.quota.membership.whole")}
					error={amount && !valid ? t("me.quota.membership.whole") : undefined}
					onChange={(e) => {
						setAmount(e.target.value);
						quote.reset();
						order.reset();
					}}
				/>
			)}
			{price && (
				<strong role="status" className="text-h3 tabular-nums">
					{plan && (price.dailyPoints ?? dailyPoints) !== undefined ? (
						<>
							{t("me.quota.membership.dailyPoints", {
								points: (price.dailyPoints ?? dailyPoints)?.toLocaleString(locale),
							})}
							<span className="block text-body">
								{t("me.quota.membership.extraPoints", { points: price.points.toLocaleString(locale) })}
							</span>
						</>
					) : (
						t("me.quota.membership.points", { points: price.points.toLocaleString(locale) })
					)}
				</strong>
			)}
			{(quote.isError || order.isError) && (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t(
						tierConflict
							? "me.quota.membership.tierConflict"
							: conflict
								? "me.quota.membership.changed"
								: "me.quota.membership.failed",
					)}
				</p>
			)}
			{conflict ? null : order.data ? (
				<p role="status">{t("me.quota.membership.pending", { date: cycleTime(order.data.expiresAt, locale) })}</p>
			) : (
				<Button variant="primary" pill disabled={disabled} onClick={next}>
					{busy
						? t("app.loading")
						: quote.isError || order.isError
							? t("app.retry")
							: quote.data
								? t("me.quota.membership.order")
								: plan
									? t("me.quota.membership.selectPlan", { name: t(`me.quota.membership.${plan}`) })
									: t("me.quota.membership.check")}
				</Button>
			)}
			<p className="text-caption text-[var(--color-text-secondary)]">
				{!plan && t("me.quota.membership.topupTerms")} {t("me.quota.membership.previewOrder")}
			</p>
		</>
	);
}

export function PointsWallet({ wallet, dailyPoints }: { wallet: Wallet; dailyPoints?: number | undefined }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const storage = useStorageQuota();
	const bytes = (n: number) => formatStorageBytes(n, locale);
	const points = (n: number) => t("me.quota.membership.points", { points: n.toLocaleString(locale) });
	return (
		<>
			<div>
				<p className="text-caption text-[var(--color-text-secondary)]">
					{t(`me.quota.membership.${wallet.tier}`)}
					{wallet.expiresAt && <> · {t("me.quota.expires", { date: cycleTime(wallet.expiresAt, locale) })}</>}
				</p>
				<strong className="text-h3 tabular-nums">
					{points(
						wallet.gift + wallet.membership + wallet.purchased + (wallet.legacy ?? 0) + (wallet.daily?.remaining ?? 0),
					)}
				</strong>
			</div>
			<ListGroup>
				{wallet.daily && (
					<ListRow
						title={t("me.quota.membership.dailyRow")}
						trailing={points(wallet.daily.remaining)}
						subtitle={
							dailyPoints !== undefined
								? t("me.quota.membership.dailyRefresh", { points: dailyPoints })
								: t("me.quota.membership.dailyHint")
						}
					/>
				)}
				{wallet.legacy ? <ListRow title={t("me.quota.membership.legacy")} trailing={points(wallet.legacy)} /> : null}
				{(["gift", "membership", "purchased"] as const)
					.filter((source) => wallet[source] > 0 || (!wallet.daily && source === "membership"))
					.map((source) => (
						<ListRow key={source} title={t(`me.quota.membership.${source}`)} trailing={points(wallet[source])} />
					))}
			</ListGroup>
			{wallet.entries?.length ? (
				<details className="text-caption">
					<summary className="cursor-pointer">{t("me.quota.membership.details")}</summary>
					{wallet.entries.map((item) => (
						<p
							key={`${item.source}-${item.createdAt}-${item.expiresAt}-${item.points}`}
							className="mt-[var(--spacing-2)]"
						>
							{t(`me.quota.membership.${item.source}`)} · {points(item.points)} ·{" "}
							{item.expiresAt
								? t("me.quota.expires", { date: cycleTime(item.expiresAt, locale) })
								: t("me.quota.membership.forever")}
						</p>
					))}
				</details>
			) : null}
			<p className="text-caption text-[var(--color-text-secondary)]">{t("me.quota.membership.background")}</p>
			<ListGroup title={t("me.quota.membership.storage")}>
				{storage.data ? (
					(["attachments", "meetings"] as const).map((type) => {
						const cap = storage.data[type];
						return (
							<ListRow
								key={type}
								title={t(`me.quota.membership.${type}`)}
								trailing={
									cap.limitBytes === null ? bytes(cap.usedBytes) : `${bytes(cap.usedBytes)} / ${bytes(cap.limitBytes)}`
								}
							/>
						);
					})
				) : (
					<ListRow title={storage.isError ? t("app.retry") : t("app.loading")} onClick={() => void storage.refetch()} />
				)}
			</ListGroup>
		</>
	);
}
