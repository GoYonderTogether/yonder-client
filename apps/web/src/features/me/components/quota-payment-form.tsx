import type { BillingProvider, QuotaResponse } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { usePointsCheckout } from "@yonder/ui-data";
import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { pointProviders, type useCheckoutMode } from "../../../lib/payment-providers.ts";
import { AlipayIcon } from "../../shared/alipay-icon.tsx";
import { formatPoints } from "./quota-points.ts";

type Plan = NonNullable<QuotaResponse["membership"]>["plans"][number];
type Tier = Plan["id"];
type Quote = ReturnType<typeof usePointsCheckout>["quote"]["mutateAsync"];
type Selection = Parameters<Quote>[0];
type Offer = {
	providers: BillingProvider[];
	amountMinor: number;
	points: number;
	dailyPoints: number | undefined;
	selection: Selection;
};
export type PlanOffer = Offer & { selection: { plan: Exclude<Tier, "free"> } };
export type PlanPayment = {
	planAction?: string | undefined;
	planOffer?: PlanOffer | undefined;
	quoteFailed?: boolean | undefined;
	onRetryQuote?: (() => void) | undefined;
};

async function verify<T extends Selection>(quote: Quote, selection: T, appId?: string) {
	const offer = await quote(selection);
	const { amountMinor, points, dailyPoints } = offer;
	const providers = pointProviders(
		offer.providers ?? (offer.provider ? [offer.provider] : []),
		offer.wechatApp ? appId : undefined,
	);
	if (
		!providers.length ||
		offer.currency !== "CNY" ||
		amountMinor === undefined ||
		!Number.isSafeInteger(amountMinor) ||
		amountMinor <= 0 ||
		!Number.isSafeInteger(points) ||
		points <= 0 ||
		("plan" in selection
			? !dailyPoints || dailyPoints < 0 || !Number.isSafeInteger(dailyPoints)
			: amountMinor !== selection.yuan * 100 || dailyPoints !== undefined)
	)
		throw Error("Unexpected point offer");
	return { amountMinor, points, dailyPoints, selection, providers };
}

type Prices = {
	offers: Partial<Record<Tier, PlanOffer>>;
	failed: Partial<Record<Tier, boolean>>;
};
// A plan tab, its detail and its checkout must all use the very same quote.
export function usePlanPrices(plans: Plan[], checkout: ReturnType<typeof useCheckoutMode>, activeTier: Tier) {
	const {
		quote: { mutateAsync: quote },
	} = usePointsCheckout();
	const appId = typeof checkout === "object" ? checkout.appId : undefined;
	const enabled = checkout === "live" || !!appId;
	const [version, refresh] = useState(0);
	const [result, setResult] = useState<Prices & { key: string }>();
	const key = JSON.stringify([plans, activeTier, appId, enabled, version]);
	const currentPlans = useEffectEvent(() => plans);
	useEffect(() => {
		if (!enabled) return;
		let stale = false;
		const tiers = ["free", "plus", "pro", "max"];
		const timer = setTimeout(() => {
			for (const { id, monthlyPoints, dailyPoints } of currentPlans()) {
				if (id === "free" || tiers.indexOf(id) < tiers.indexOf(activeTier)) continue;
				void verify(quote, { plan: id }, appId)
					.then((offer) => {
						if (offer.points !== monthlyPoints || offer.dailyPoints !== dailyPoints) throw Error("Plan terms changed");
						if (!stale)
							setResult((prev) => ({
								...prev,
								key,
								offers: { ...(prev?.key === key && prev.offers), [id]: offer },
								failed: prev?.key === key ? prev.failed : {},
							}));
					})
					.catch(() => {
						if (!stale)
							setResult((prev) => ({
								key,
								failed: { ...(prev?.key === key && prev.failed), [id]: true },
								offers: prev?.key === key ? prev.offers : {},
							}));
					});
			}
		}, 0);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [quote, key, enabled, activeTier, appId]);
	const current: Prices = result?.key === key ? result : { offers: {}, failed: {} };
	return { ...current, retry: () => refresh((n) => n + 1) };
}

export function PaymentForm({
	appId,
	plan,
	planAction,
	planOffer,
	quoteFailed,
	onRetryQuote,
	terms,
	quote,
	price,
	onPay,
	initialAmount,
}: PlanPayment & {
	appId?: string | undefined;
	plan: Exclude<Tier, "free"> | undefined;
	terms?: string | undefined;
	quote: Quote;
	price: (minor: number) => string;
	initialAmount?: string | undefined;
	onPay: (offer: Offer, provider: BillingProvider) => void;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const [amount, setAmount] = useState(initialAmount ?? "10");
	const [verified, setVerified] = useState<Offer>();
	const [failed, setFailed] = useState(false);
	const [retry, requestAgain] = useState(0);
	const valid = !!plan || /^[1-9]\d{0,3}$/.test(amount);
	function change(next: string) {
		if (amount === next) return;
		setVerified(undefined);
		setFailed(false);
		requestAgain(0);
		setAmount(next);
	}
	useEffect(() => {
		if (!valid || planAction) return;
		let stale = false;
		const timer = setTimeout(
			() => {
				void verify(quote, plan ? { plan } : { yuan: Number(amount) }, appId).then(
					(offer) => {
						if (!stale) setVerified(offer);
					},
					() => {
						if (!stale) setFailed(true);
					},
				);
			},
			plan || retry ? 0 : 250,
		);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [valid, amount, plan, planAction, appId, quote, retry]);
	const chosen = planAction ? (planOffer?.selection.plan === plan ? planOffer : undefined) : verified;
	const error = planAction ? quoteFailed : failed;
	return (
		<div className={planAction ? "point-payment-plan" : "point-payment text-body"}>
			{!plan && (
				<>
					<fieldset className="point-payment-presets" aria-label={t("me.quota.membership.amountLabel")}>
						{[10, 50, 100, 500].map((yuan) => (
							<Button key={yuan} size="lg" aria-pressed={String(yuan) === amount} onClick={() => change(String(yuan))}>
								{price(yuan * 100)}
							</Button>
						))}
					</fieldset>
					<label className="point-payment-input">
						<span>{t("me.quota.membership.customAmount")}</span>
						<span>
							¥
							<input
								aria-label={t("me.quota.membership.yuan")}
								inputMode="numeric"
								autoComplete="off"
								placeholder={t("me.quota.membership.amountPlaceholder")}
								value={amount}
								aria-invalid={!!amount && !valid}
								size={amount ? Math.min(6, amount.length) : 10}
								onFocus={(e) => e.currentTarget.select()}
								onChange={(e) => change(e.target.value)}
							/>
						</span>
					</label>
					{amount && !valid && (
						<p className="text-caption text-[var(--color-danger)]" role="alert">
							{t("me.quota.membership.whole")}
						</p>
					)}
					<div>
						<div className="point-payment-summary" role="status">
							<span>{t("me.quota.membership.receivePoints")}</span>
							<strong className="text-h1">
								{chosen
									? t("me.quota.membership.points", { points: formatPoints(chosen.points, locale) })
									: valid && !error
										? t("app.loading")
										: "—"}
							</strong>
						</div>
						<p className="point-payment-note text-caption">{t("me.quota.membership.topupNotice")}</p>
					</div>
				</>
			)}
			{plan && !planAction && (
				<>
					<strong>{t("me.quota.membership.paymentTerm", { plan: t(`me.quota.membership.${plan}`) })}</strong>
					{chosen && (
						<div role="status">
							{t("me.quota.membership.dailyPoints", { points: formatPoints(chosen.dailyPoints ?? 0, locale) })} ·{" "}
							{t("me.quota.membership.extraPoints", { points: formatPoints(chosen.points, locale) })}
						</div>
					)}
					{terms}
				</>
			)}
			{error ? (
				<>
					<p role="alert">{t("me.quota.membership.quoteFailed")}</p>
					<Button
						pill
						block
						onClick={() => {
							if (planAction) onRetryQuote?.();
							else {
								setFailed(false);
								requestAgain((n) => n + 1);
							}
						}}
					>
						{t("commerce.checkAgain")}
					</Button>
				</>
			) : chosen ? (
				chosen.providers.map((provider, index) => (
					<Button
						key={provider}
						size="lg"
						variant={index ? "secondary" : "primary"}
						pill
						block
						onClick={() => onPay(chosen, provider)}
					>
						{provider === "alipay" && <AlipayIcon />}
						{planAction ? (
							<>
								{chosen.providers.length > 1 && <>{t(`commerce.billing.${provider}`)} · </>}
								{planAction} · {price(chosen.amountMinor)}
							</>
						) : provider === "wechat" ? (
							`${t("commerce.billing.wechat")} ${price(chosen.amountMinor)}`
						) : (
							t("me.quota.membership.pay", { price: price(chosen.amountMinor) })
						)}
					</Button>
				))
			) : (
				<Button size="lg" variant="primary" pill block disabled>
					{planAction ?? t(plan ? "me.quota.membership.membership" : "me.quota.membership.recharge")}
				</Button>
			)}
			{plan && (
				<p className="text-caption text-center">
					{chosen?.providers.length === 1 && <>{t(`commerce.billing.${chosen.providers[0]}`)} · </>}
					{t("me.quota.membership.paymentTerms")}
				</p>
			)}
		</div>
	);
}
