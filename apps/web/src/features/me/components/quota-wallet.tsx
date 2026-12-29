import { ApiError } from "@yonder/api-client";
import type { QuotaResponse } from "@yonder/protocol";
import { Button, ListGroup, ListRow, MembershipMark, TextField } from "@yonder/ui-components";
import { usePointsCheckout, useStorageQuota } from "@yonder/ui-data";
import { Overlay, PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { ChevronRight, Cloud, Gift, History, Layers, type LucideIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCheckoutMode } from "../../../lib/payment-providers.ts";
import { canPay, LiveCheckout, PaymentReminder } from "./quota-payment.tsx";
import type { PlanPayment } from "./quota-payment-form.tsx";
import "./quota-wallet.css";
import { cycleTime, resetLabel } from "./quota-share.ts";
import { cloudBytes } from "./quota-storage.tsx";

type Wallet = NonNullable<NonNullable<QuotaResponse["membership"]>["wallet"]>;
type PaidPlan = Exclude<Wallet["tier"], "free">;

type Props = PlanPayment & {
	terms?: string | undefined;
	onDone?: (() => void) | undefined;
	onOrderChange?: ((active: boolean) => void) | undefined;
	plan?: PaidPlan;
	dailyPoints?: number | undefined;
	checkout?: ReturnType<typeof useCheckoutMode>;
};
export function checkoutAvailable(checkout: Props["checkout"]) {
	return checkout !== "disabled" && (checkout !== "live" || canPay());
}
export function PointsCheckout(props: Props) {
	const { t } = useTranslation();
	if (!checkoutAvailable(props.checkout)) return <p className="text-caption">{t("me.quota.membership.unavailable")}</p>;
	return props.checkout === "live" || typeof props.checkout === "object" ? (
		<LiveCheckout
			appId={typeof props.checkout === "object" ? props.checkout.appId : undefined}
			plan={props.plan}
			planAction={props.planAction}
			planOffer={props.planOffer}
			quoteFailed={props.quoteFailed}
			onRetryQuote={props.onRetryQuote}
			onDone={props.onDone}
			onOrderChange={props.onOrderChange}
			terms={props.terms}
		/>
	) : (
		<>
			{props.terms && <p className="text-body">{props.terms}</p>}
			<PreviewCheckout {...props} />
		</>
	);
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

function summaryValue(points: number, locale: string) {
	// Restore four-decimal ledger precision before truncating so exact hundredths such as 0.29 survive.
	const hundredths = Math.floor(Math.round(points * 10_000) / 100);
	if (points > 0 && hundredths === 0) return "<0.01";
	return (hundredths / 100).toLocaleString(locale, { maximumFractionDigits: 2 });
}
function availablePoints(wallet: Wallet) {
	return wallet.gift + wallet.membership + wallet.purchased + (wallet.legacy ?? 0) + (wallet.daily?.remaining ?? 0);
}
const chevron = <ChevronRight aria-hidden size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} />;
function WalletRow({
	icon: Icon,
	label,
	value,
	onClick,
}: {
	icon: LucideIcon;
	label: string;
	value?: string;
	onClick: () => void;
}) {
	const { mode } = useShellChrome();
	return (
		<button type="button" className="wallet-row" onClick={onClick}>
			<Icon aria-hidden strokeWidth={ICON_STROKE.normal} size={mode === "mobile" ? ICON_SIZE.md : ICON_SIZE.sm} />
			<span>{label}</span>
			{value && <small className="text-caption text-[var(--color-text-secondary)]">{value}</small>}
			{chevron}
		</button>
	);
}
export function BalanceSummary({
	wallet,
	recharge,
	cards,
	reset,
}: {
	wallet: Wallet;
	recharge?: (() => void) | undefined;
	cards?: { count: number; open: () => void };
	reset?: string;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const total = summaryValue(availablePoints(wallet), locale);
	const label = t("me.quota.membership.balanceTitle", { tier: t(`me.quota.membership.${wallet.tier}`) });
	return (
		<section className="wallet-balance" aria-label={label}>
			<span className="text-body text-[var(--color-text-secondary)]">{t("me.quota.membership.available")}</span>
			<strong className="wallet-sum" data-long={total.length > 7 || undefined} key={total} aria-live="polite">
				{total}
			</strong>
			{reset && <span className="text-caption text-[var(--color-text-secondary)]">{reset}</span>}
			<div className="wallet-actions">
				{recharge && (
					<button type="button" onClick={recharge}>
						{t("me.quota.membership.recharge")}
					</button>
				)}
				{cards && (
					<button type="button" className="wallet-cards" onClick={cards.open}>
						{t("me.quota.cards")}{" "}
						<span className="text-caption whitespace-nowrap">{t("me.quota.cardCount", { amount: cards.count })}</span>
					</button>
				)}
			</div>
		</section>
	);
}

export function WalletHome({
	quota,
	catalog,
	wallet,
	open,
	invite,
	cards,
}: {
	quota: QuotaResponse;
	catalog: NonNullable<QuotaResponse["membership"]>;
	wallet: Wallet;
	open: (page: string) => void;
	invite: string;
	cards: (done: () => void) => ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const [view, show] = useState<"recharge" | "cards" | null>(null);
	const [ordered, setOrdered] = useState(false);
	const checkout = useCheckoutMode(catalog);
	const total = useStorageQuota().data?.total;
	const live = checkout === "live" || typeof checkout === "object";
	const close = () => {
		show(null);
		setOrdered(false);
	};
	const recharge = () => show("recharge");
	const daily = wallet.daily?.granted ?? catalog.plans.find((p) => p.id === wallet.tier)?.dailyPoints;
	const subtitle = wallet.expiresAt
		? t("me.quota.expires", {
				date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Asia/Shanghai" }).format(
					new Date(wallet.expiresAt),
				),
			})
		: daily !== undefined
			? t("me.quota.membership.dailyBonus", { points: daily.toLocaleString(locale) })
			: null;
	return (
		<div className="wallet-page">
			<PageFrame
				title={t("me.quota.membership.home")}
				width="full"
				action={
					<Button variant="link" size="sm" onClick={() => open("history")}>
						{t("me.quota.history")}
					</Button>
				}
			>
				<div className="wallet-home">
					<BalanceSummary
						wallet={wallet}
						reset={resetLabel(quota, locale, t)}
						recharge={checkoutAvailable(checkout) ? recharge : undefined}
						cards={{ count: quota.resetCards?.items.length ?? 0, open: () => show("cards") }}
					/>
					{live && !view && (
						<PaymentReminder appId={typeof checkout === "object" ? checkout.appId : undefined} onResume={recharge} />
					)}
					<button
						type="button"
						className="wallet-member"
						data-tier={wallet.tier}
						data-membership-mark={wallet.tier}
						onClick={() => open("plans")}
					>
						<span className="wallet-mark">
							<MembershipMark tier={wallet.tier} />
						</span>
						<span className="wallet-plan">
							<strong>{t(`me.quota.membership.${wallet.tier}`)}</strong>
							{subtitle && <small>{subtitle}</small>}
						</span>
						<span className="wallet-target">
							{t("me.quota.membership.center")}
							{chevron}
						</span>
					</button>
					<div className="wallet-links">
						<WalletRow icon={Layers} label={t("me.quota.membership.breakdown")} onClick={() => open("details")} />
						<WalletRow icon={Gift} label={invite} onClick={() => open("invite")} />
						{total && (
							<WalletRow
								icon={Cloud}
								label={t("me.quota.membership.storage")}
								value={`${cloudBytes(total.usedBytes, locale)} / ${cloudBytes(total.limitBytes, locale)}`}
								onClick={() => open("storage")}
							/>
						)}
					</div>
				</div>
			</PageFrame>
			<Overlay
				mode={mode}
				open={view !== null}
				title={t(
					view === "cards"
						? "me.quota.cards"
						: ordered
							? "me.quota.membership.orderTitle"
							: "me.quota.membership.recharge",
				)}
				size="small"
				mobilePresentation="sheet"
				closeLabel={t("app.close")}
				onClose={close}
			>
				<div className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-5)]">
					{view === "recharge" ? (
						<PointsCheckout checkout={checkout} onDone={close} onOrderChange={setOrdered} />
					) : view === "cards" ? (
						cards(close)
					) : null}
				</div>
			</Overlay>
		</div>
	);
}

export function PointsWallet({
	wallet,
	dailyPoints,
	onHistory,
}: {
	wallet: Wallet;
	dailyPoints?: number | undefined;
	onHistory?: () => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;

	const points = (n: number) =>
		t("me.quota.membership.points", { points: n.toLocaleString(locale, { maximumFractionDigits: 4 }) });
	return (
		<div className="wallet-details">
			<div className="flex justify-between items-baseline gap-[var(--spacing-2)]">
				<span className="text-body">{t("me.quota.membership.available")}</span>
				<strong className="text-h3 tabular-nums">{points(availablePoints(wallet))}</strong>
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
					.filter(
						(source) =>
							wallet[source] > 0 ||
							(source === "membership" && (!wallet.daily || wallet.tier !== "free")) ||
							(source === "purchased" && wallet.daily),
					)
					.map((source) => (
						<ListRow
							key={source}
							title={t(`me.quota.membership.${source}`)}
							subtitle={source === "purchased" && wallet.purchased > 0 ? t("me.quota.membership.forever") : undefined}
							trailing={points(wallet[source])}
						/>
					))}
			</ListGroup>
			{wallet.paused?.map((period) => (
				<p className="text-caption" key={period.startsAt}>
					{t("me.quota.membership.resumeTier", {
						tier: t(`me.quota.membership.${period.tier}`),
						start: cycleTime(period.startsAt, locale),
						end: cycleTime(period.expiresAt, locale),
					})}
				</p>
			))}
			{onHistory && (
				<div className="wallet-links">
					<WalletRow icon={History} label={t("me.quota.history")} onClick={onHistory} />
				</div>
			)}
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
		</div>
	);
}
