import type { QuotaResponse } from "@yonder/protocol";
import { MembershipMark, Segmented } from "@yonder/ui-components";
import { useStorageQuota } from "@yonder/ui-data";
import { Overlay, PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { ChartNoAxesColumn, Check, CirclePlus, WalletCards } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCheckoutMode } from "../../../lib/payment-providers.ts";
import { usePlanPrices } from "./quota-payment-form.tsx";
import { cycleTime, resetLabel, share } from "./quota-share.ts";
import { cloudBytes } from "./quota-storage.tsx";
import { checkoutAvailable, PointsCheckout } from "./quota-wallet.tsx";
import "./quota-membership.css";

type Catalog = NonNullable<QuotaResponse["membership"]>;
const tiers = ["free", "plus", "pro", "max"];

function Grant({ label, points, hint }: { label: string; points: string; hint?: string | undefined }) {
	return (
		<div className="membership-grant">
			<div>
				<Check aria-hidden size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} />
				{label}
				<strong>{points}</strong>
			</div>
			{hint && <p>{hint}</p>}
		</div>
	);
}

export function QuotaMembership({
	quota,
	catalog,
	reserved,
	initialPlan,
	onOpen,
	children,
}: {
	quota?: QuotaResponse;
	catalog: Catalog;
	reserved?: boolean;
	initialPlan?: string | undefined;
	onOpen: (page: string) => void;
	children?: (navigate: (page: string) => void) => ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const [selection, select] = useState<string | undefined>(initialPlan);
	const storage = useStorageQuota().data;
	const [ordered, setOrdered] = useState(false);
	const [view, setView] = useState<"packs" | "usage" | "compare" | null>(null);
	const { wallet, plans } = catalog;
	const checkout = useCheckoutMode(wallet ? catalog : undefined);
	const active = wallet?.tier ?? "free";
	const lower = (tier: string) => tiers.indexOf(tier) < tiers.indexOf(active);
	const selected = selection ?? (wallet ? (active === "free" ? "plus" : active) : "pro");
	const plan =
		plans.find(({ id }) => id === selected && !lower(id)) ??
		plans.find(({ id }) => id === active) ??
		plans.find(({ id }) => !lower(id));
	const { offers, failed, retry } = usePlanPrices(plans, checkout, active);
	if (!plan) return null;
	const daily = quota?.pools.main.daily;
	const free = plan.id === "free";
	const renew = !free && plan.id === active;
	const upgrade = active !== "free" && !renew;
	const activeDaily = wallet?.daily?.granted;
	const changed =
		renew && activeDaily !== undefined && plan.dailyPoints !== undefined && activeDaily !== plan.dailyPoints;
	const gain =
		plan.dailyPoints !== undefined && activeDaily !== undefined
			? Math.max(0, plan.dailyPoints - activeDaily)
			: undefined;
	const capacity = wallet && storage?.total ? storage.limits?.[plan.id] : undefined;
	const name = t(`me.quota.membership.${plan.id}`);
	const action = t(
		renew ? "me.quota.membership.renew" : upgrade ? "me.quota.membership.upgrade" : "me.quota.membership.activate",
		{ name },
	);
	const points = (value: number) => t("me.quota.membership.points", { points: value.toLocaleString(locale) });
	const price = (value: number) =>
		new Intl.NumberFormat(locale, {
			style: "currency",
			currency: "CNY",
			minimumFractionDigits: value % 100 ? 2 : 0,
		}).format(value / 100);
	const offer = offers[plan.id];
	const prior = plans[plans.indexOf(plan) - 1];
	const buy = !!wallet && checkoutAvailable(checkout);
	const icon = { size: ICON_SIZE.md, strokeWidth: ICON_STROKE.normal, "aria-hidden": true } as const;
	const back = () => onOpen("");
	const tools = !wallet && (
		<div className="membership-tools">
			{catalog.packs.length > 0 && (
				<button type="button" onClick={() => setView("packs")}>
					<CirclePlus {...icon} />
					{t("me.quota.membership.topup")}
				</button>
			)}
			{quota?.resetCards && (
				<button type="button" onClick={() => onOpen("cards")}>
					<WalletCards {...icon} />
					{t("me.quota.membership.cards")}
				</button>
			)}
			<button type="button" onClick={() => setView("usage")}>
				<ChartNoAxesColumn {...icon} />
				{t("me.quota.membership.usage")}
			</button>
		</div>
	);
	return (
		<div className="membership-page" data-tier={plan.id}>
			<PageFrame
				action={tools}
				title={
					wallet ? (
						<h1 className="text-h3 font-semibold text-[var(--membership-ink)]">{t("me.quota.membership.center")}</h1>
					) : undefined
				}
				width="full"
			>
				<div className="membership-body">
					<div>
						<div className="membership-logo" key={plan.id}>
							<MembershipMark tier={plan.id} />
						</div>
						<p className="membership-tagline">{t(`me.quota.membership.subtitle.${plan.id}`)}</p>
						<Segmented
							className="membership-tabs"
							size="tiles"
							aria-label={t("me.quota.membership.title")}
							disabled={ordered}
							options={plans.map(({ id }) => {
								const amount = offers[id]?.amountMinor;
								return {
									value: id,
									disabled: lower(id),
									label: (
										<>
											{t(`me.quota.membership.${id}`)}
											{wallet && (
												<small aria-hidden>
													{id === active
														? t("me.quota.membership.currentPlan")
														: lower(id)
															? t("me.quota.membership.lower")
															: amount
																? price(amount)
																: buy
																	? "—"
																	: ""}
												</small>
											)}
										</>
									),
								};
							})}
							value={plan.id}
							onChange={select}
						/>
						{active !== "free" && <p className="membership-note">{t("me.quota.membership.lowerLater")}</p>}
					</div>
					<div className="membership-details">
						<section className="membership-benefits" aria-live="polite">
							<div className="membership-heading">
								<strong>
									{offer ? (
										<>
											{price(offer.amountMinor)} <small>{t("me.quota.membership.term")}</small>
										</>
									) : (
										name
									)}
								</strong>
								<span>
									{offer
										? renew
											? action
											: name
										: wallet && active === plan.id
											? t("me.quota.membership.currentPlan")
											: null}
								</span>
							</div>
							{plan.dailyPoints !== undefined && (
								<Grant
									label={t("me.quota.membership.dailyGrant")}
									points={points(plan.dailyPoints)}
									hint={t("me.quota.membership.dailyHint")}
								/>
							)}
							{plan.monthlyPoints > 0 && (
								<Grant
									label={t(
										plan.dailyPoints !== undefined ? "me.quota.membership.extraGrant" : "me.quota.membership.monthly",
									)}
									points={points(plan.monthlyPoints)}
									hint={t("me.quota.membership.extraHint")}
								/>
							)}
							{capacity !== undefined && capacity > 0 && (
								<Grant
									label={t("me.quota.membership.storage")}
									points={cloudBytes(capacity, locale)}
									hint={
										storage?.retention
											? t("me.quota.membership.temporaryGrant", { days: storage.retention.days })
											: undefined
									}
								/>
							)}
							{!wallet && prior && plan.dailyPoints === undefined && (
								<Grant
									label={t("me.quota.membership.increase", { name: t(`me.quota.membership.${prior.id}`) })}
									points={points(plan.monthlyPoints - prior.monthlyPoints)}
								/>
							)}
						</section>
						{wallet ? (
							<>
								<div className="membership-terms">
									{renew && wallet.expiresAt && (
										<p>{t("me.quota.expires", { date: cycleTime(wallet.expiresAt, locale) })}</p>
									)}
									{free
										? t("me.quota.membership.freeHint")
										: changed
											? t("me.quota.membership.changedRenewHint", { activeDaily })
											: renew
												? t("me.quota.membership.renewHint")
												: gain !== undefined
													? t(upgrade ? "me.quota.membership.upgradeTerms" : "me.quota.membership.activation", {
															name: t(`me.quota.membership.${active}`),
															points: gain.toLocaleString(locale),
														})
													: t(upgrade ? "me.quota.membership.upgradeHint" : "me.quota.membership.paidTerms")}
									{renew &&
										wallet.paused?.map((period) => (
											<p key={period.startsAt}>
												{t("me.quota.membership.resumeTier", {
													tier: t(`me.quota.membership.${period.tier}`),
													start: cycleTime(period.startsAt, locale),
													end: cycleTime(period.expiresAt, locale),
												})}
											</p>
										))}
								</div>
								{plan.id === "free" ? (
									<button className="membership-action" type="button" onClick={back}>
										{t("app.back")}
									</button>
								) : buy ? (
									<PointsCheckout
										key={checkout === "preview" || !checkout ? plan.id : "live"}
										checkout={checkout}
										plan={plan.id}
										planOffer={offer}
										planAction={action}
										quoteFailed={failed[plan.id]}
										onRetryQuote={retry}
										dailyPoints={plan.dailyPoints}
										onDone={back}
										onOrderChange={setOrdered}
									/>
								) : (
									<p className="membership-note">{t("me.quota.membership.unavailable")}</p>
								)}
							</>
						) : (
							<button className="membership-action" type="button" onClick={() => setView("compare")}>
								{t("me.quota.membership.compare")}
							</button>
						)}
					</div>
				</div>
			</PageFrame>
			{!wallet && (
				<Overlay
					mode={mode}
					open={view !== null}
					title={t(
						view === "usage"
							? "me.quota.membership.usage"
							: view === "packs"
								? "me.quota.membership.topup"
								: "me.quota.membership.compare",
					)}
					size="small"
					mobilePresentation={view === "usage" ? "tall-sheet" : "sheet"}
					closeLabel={t("app.close")}
					onClose={() => setView(null)}
				>
					<div className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-5)]">
						{view === "usage" && quota && daily ? (
							<>
								<div>
									<p className="text-body">
										{t(reserved && daily.remaining > 0 ? "me.quota.reservedLeft" : "me.quota.todayLeft")}{" "}
										<strong className="tabular-nums">{share(daily.remaining, daily.granted, locale)}</strong>
									</p>
									<p className="text-caption">{resetLabel(quota, locale, t)}</p>
									{daily.remaining <= 0 && quota.pools.main.remaining > 0 && (
										<p className="text-caption">{t("me.quota.usingExtra")}</p>
									)}
								</div>
								{children?.((page) => {
									setView(null);
									onOpen(page);
								})}
							</>
						) : (
							<>
								{view === "packs" ? (
									<ul className="flex flex-wrap gap-[var(--spacing-3)]">
										{catalog.packs.map((pack) => (
											<li key={pack.points}>{points(pack.points)}</li>
										))}
									</ul>
								) : (
									<div className="membership-compare">
										{plans.map((option) => (
											<button
												key={option.id}
												type="button"
												aria-pressed={option.id === plan.id}
												onClick={() => {
													select(option.id);
													setView(null);
												}}
											>
												<span>{t(`me.quota.membership.${option.id}`)}</span>
												<strong className="text-end tabular-nums">
													{t(
														option.dailyPoints !== undefined
															? "me.quota.membership.dailyPoints"
															: "me.quota.membership.monthlyPoints",
														{ points: (option.dailyPoints ?? option.monthlyPoints).toLocaleString(locale) },
													)}
													{option.dailyPoints !== undefined && option.monthlyPoints > 0 && (
														<span className="block text-caption">
															{t("me.quota.membership.extraPoints", {
																points: option.monthlyPoints.toLocaleString(locale),
															})}
														</span>
													)}
												</strong>
												<Check {...icon} className={option.id === plan.id ? "" : "invisible"} />
											</button>
										))}
									</div>
								)}
								<p className="text-caption text-[var(--color-text-secondary)]">{t("me.quota.membership.preview")}</p>
							</>
						)}
					</div>
				</Overlay>
			)}
		</div>
	);
}
