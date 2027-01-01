import { ApiError } from "@yonder/api-client";
import type { QuotaResponse } from "@yonder/protocol";
import { Button, ListGroup, ListRow, MembershipMark, TextField } from "@yonder/ui-components";
import { usePointsCheckout, useStorageQuota } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { ChevronRight, Cloud, Gift, History, type LucideIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useCheckoutMode } from "../../../lib/payment-providers.ts";
import { QuotaFrame } from "./quota-frame.tsx";
import { HistoryFilter, PointHistory } from "./quota-history.tsx";
import { canPay, LiveCheckout, PaymentReminder } from "./quota-payment.tsx";
import type { PlanPayment } from "./quota-payment-form.tsx";
import { availablePoints, formatPoints, validPoints, type Wallet, walletDaily } from "./quota-points.ts";
import "./quota-wallet.css";
import { cycleTime } from "./quota-share.ts";
import { cloudBytes } from "./quota-storage.tsx";

export { availablePoints, walletDaily } from "./quota-points.ts";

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
								points: formatPoints(price.dailyPoints ?? dailyPoints ?? 0, locale),
							})}
							<span className="block text-body">
								{t("me.quota.membership.extraPoints", { points: formatPoints(price.points, locale) })}
							</span>
						</>
					) : (
						t("me.quota.membership.points", { points: formatPoints(price.points, locale) })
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

export function refillTime(wallet: Wallet, locale: string, cycleResetsAt?: string) {
	const daily = walletDaily(wallet);
	if (!daily) return;
	const time = [daily.resetsAt, cycleResetsAt].map((value) => Date.parse(value ?? "")).find(Number.isFinite);
	if (time === undefined) return;
	return new Intl.DateTimeFormat(locale, {
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		timeZone: "Asia/Shanghai",
	}).format(time);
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
	value?: string | undefined;
	onClick: () => void;
}) {
	const { mode } = useShellChrome();
	return (
		<button type="button" className="wallet-row" onClick={onClick}>
			<Icon aria-hidden strokeWidth={ICON_STROKE.normal} size={mode === "mobile" ? ICON_SIZE.md : ICON_SIZE.sm} />
			<span>{label}</span>
			{value && <small className="text-caption">{value}</small>}
			{chevron}
		</button>
	);
}

export function BalanceSummary({ wallet, cycleResetsAt }: { wallet: Wallet; cycleResetsAt?: string | undefined }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const available = availablePoints(wallet);
	const total = formatPoints(available, locale);
	const label = t("me.quota.membership.balanceTitle", { tier: t(`me.quota.membership.${wallet.tier}`) });
	const daily = walletDaily(wallet);
	const mixed = daily && available > daily.remaining;
	const time = refillTime(wallet, locale, cycleResetsAt);
	const refill = time && t("me.quota.membership.refillAt", { time });
	const remaining = daily && formatPoints(daily.remaining, locale);
	const granted = daily && formatPoints(daily.granted, locale);
	return (
		<section className="wallet-balance" aria-label={label} data-mixed={mixed || undefined}>
			<span>{t("me.quota.membership.available")}</span>
			<div className="wallet-sum" aria-live="polite" data-long={total.length > 7 || undefined}>
				<strong>{total}</strong>
				<span>{t("me.quota.membership.pointUnit")}</span>
			</div>
			{mixed && (
				<div className="wallet-daily-row">
					<span className="wallet-daily-label">
						{t("me.quota.membership.todayGrant")}
						{refill && <small>{refill}</small>}
					</span>
					<span className="wallet-daily-value">
						{daily.remaining === 0 ? (
							t("me.quota.membership.usedUp")
						) : (
							<Trans
								i18nKey="me.quota.membership.dailyRemaining"
								values={{ remaining, granted }}
								components={{ value: <strong /> }}
							/>
						)}
					</span>
				</div>
			)}
			{daily && (
				<meter
					className="wallet-meter"
					aria-label={t("me.quota.membership.dailyLeft")}
					min={0}
					max={daily.granted}
					value={Math.min(daily.remaining, daily.granted)}
					aria-valuetext={t("me.quota.membership.points", { points: `${remaining} / ${granted}` })}
				/>
			)}
			{daily && !mixed && (
				<small>
					{daily.remaining === 0
						? t("me.quota.membership.dailySpent")
						: remaining === granted
							? t("me.quota.membership.dailyGrant")
							: t("me.quota.membership.dailyBonus", { points: granted })}
					{refill && ` · ${refill}`}
				</small>
			)}
		</section>
	);
}

export function TopUpPage({ catalog, onDone }: { catalog: QuotaResponse["membership"]; onDone: () => void }) {
	const checkout = useCheckoutMode(catalog);
	return (
		<div className="wallet-details">
			<PointsCheckout checkout={catalog?.wallet ? checkout : "disabled"} onDone={onDone} />
		</div>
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
	const [panel, setPanel] = useState<"cards" | "topup" | "history" | null>(null);
	const checkout = useCheckoutMode(catalog);
	const storage = useStorageQuota().data;
	const total = storage?.total;
	const storageInPlans = catalog.plans.some((plan) => !!storage?.limits?.[plan.id]);
	const live = checkout === "live" || typeof checkout === "object";
	const [filter, setFilter] = useState("all");
	const desktopHistory = panel === "history" && mode !== "mobile";
	const close = () => setPanel(null);
	const recharge = () => setPanel("topup");
	const fmt = (amount: number) => t("me.quota.membership.points", { points: formatPoints(amount, locale) });
	const main = quota.pools?.main;
	// A reset card restores daily points without undoing this cycle's usage, which also includes extra points.
	const usedToday =
		main?.daily && Number.isFinite(main.used) && main.used >= 0
			? t("me.quota.membership.usedToday", { points: formatPoints(main.used / 10_000, locale) })
			: undefined;
	const cardCount = t("me.quota.cardCount", {
		amount: quota.resetCards?.items.filter((card) => Date.parse(card.expiresAt) > Date.now()).length ?? 0,
	});
	const sources = [
		{ name: t("me.quota.membership.planPoints"), amount: validPoints(wallet.membership), show: wallet.tier !== "free" },
		{ name: t("me.quota.membership.gift"), amount: validPoints(wallet.gift) },
		{ name: t("me.quota.membership.legacy"), amount: validPoints(wallet.legacy) },
	].filter((entry) => entry.show || entry.amount > 0);
	const tier = t(`me.quota.membership.${wallet.tier}`);
	const end = Date.parse(wallet.expiresAt ?? "");
	const subtitle =
		wallet.tier !== "free" && Number.isFinite(end)
			? t(end <= Date.now() ? "me.quota.membership.planExpired" : "me.quota.expires", {
					date: new Intl.DateTimeFormat(locale, {
						month: "long",
						day: "numeric",
						timeZone: "Asia/Shanghai",
					}).format(end),
				})
			: null;
	return (
		<>
			<QuotaFrame tier={wallet.tier} tab="home" switchTab={() => open("plans")} locked={panel !== null}>
				<div className="wallet-home">
					<div className="wallet-identity">
						<div className="membership-logo">
							<MembershipMark tier={wallet.tier} />
						</div>
						<p className="membership-tagline">
							{wallet.tier === "free" ? (
								<>
									{t("me.quota.membership.currentPlan")} · {tier}
								</>
							) : (
								<>
									{t("me.quota.membership.planMember", { tier })}
									{subtitle && (
										<>
											{" "}
											· <time dateTime={wallet.expiresAt ?? undefined}>{subtitle}</time>
										</>
									)}
								</>
							)}
						</p>
					</div>
					<div className="wallet-panel">
						<BalanceSummary wallet={wallet} cycleResetsAt={quota.cycle?.resetsAt} />
						{sources.map((entry) => (
							<div className="wallet-fund-row" key={entry.name}>
								<span>{entry.name}</span>
								<strong>{fmt(entry.amount)}</strong>
							</div>
						))}
						<button type="button" className="wallet-fund-row" onClick={recharge}>
							<span>{t("me.quota.membership.recharged")}</span>
							{fmt(validPoints(wallet.purchased))}
							{chevron}
						</button>
						<button type="button" className="wallet-fund-row" onClick={() => setPanel("cards")}>
							<span>{t("me.quota.cards")}</span>
							{cardCount}
							{chevron}
						</button>
						<WalletTerms wallet={wallet} />
						{live && !panel && (
							<PaymentReminder appId={typeof checkout === "object" ? checkout.appId : undefined} onResume={recharge} />
						)}
					</div>
					<div className="wallet-shortcuts">
						<WalletRow
							icon={History}
							label={t("me.quota.history")}
							value={usedToday}
							onClick={() => {
								setFilter("all");
								setPanel("history");
							}}
						/>
						<WalletRow icon={Gift} label={invite} onClick={() => open("invite")} />
						{total && !storageInPlans && (
							<WalletRow
								icon={Cloud}
								label={t("me.quota.membership.storage")}
								value={`${cloudBytes(total.usedBytes, locale)} / ${cloudBytes(total.limitBytes, locale)}`}
								onClick={() => open("storage")}
							/>
						)}
					</div>
				</div>
			</QuotaFrame>
			<Overlay
				mode={mode}
				open={panel !== null}
				title={
					panel === "topup"
						? t("me.quota.membership.addPoints")
						: panel === "history"
							? t("me.quota.history")
							: t("me.quota.cards")
				}
				size="content"
				headerTools={desktopHistory && <HistoryFilter compact value={filter} onChange={setFilter} />}
				mobilePresentation={panel === "history" ? "tall-sheet" : "sheet"}
				closeLabel={t("app.close")}
				onClose={close}
			>
				<div className="flex flex-col gap-[var(--spacing-4)] px-[var(--spacing-5)] pb-[var(--spacing-5)] overflow-y-auto overscroll-contain">
					{panel === "topup" && checkoutAvailable(checkout) && (
						<div className="flex justify-between text-caption text-[var(--color-text-secondary)]">
							<span>{t("me.quota.membership.amountLabel")}</span>
							<span>
								{t("me.quota.membership.recharged")} {fmt(validPoints(wallet.purchased))}
							</span>
						</div>
					)}
					{panel === "cards" ? (
						cards(close)
					) : panel === "topup" ? (
						<PointsCheckout checkout={checkout} onDone={close} />
					) : panel === "history" ? (
						<PointHistory desktop={desktopHistory} filter={filter} onChange={setFilter} />
					) : null}
				</div>
			</Overlay>
		</>
	);
}
function WalletTerms({ wallet }: { wallet: Wallet }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const points = (n: number) => t("me.quota.membership.points", { points: formatPoints(n, locale) });
	return (
		<>
			{wallet.paused?.map((period) => (
				<p className="text-caption" key={period.startsAt}>
					{t("me.quota.membership.resumeTier", {
						tier: t(`me.quota.membership.${period.tier}`),
						start: cycleTime(period.startsAt, locale),
						end: cycleTime(period.expiresAt, locale),
					})}
				</p>
			))}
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
		</>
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

	const points = (n: number) => t("me.quota.membership.points", { points: formatPoints(n, locale) });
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
								? t("me.quota.membership.dailyRefresh", { points: formatPoints(dailyPoints, locale) })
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
			<WalletTerms wallet={wallet} />
			{onHistory && (
				<div className="wallet-links">
					<WalletRow icon={History} label={t("me.quota.history")} onClick={onHistory} />
				</div>
			)}
			<p className="text-caption text-[var(--color-text-secondary)]">{t("me.quota.membership.background")}</p>
		</div>
	);
}
