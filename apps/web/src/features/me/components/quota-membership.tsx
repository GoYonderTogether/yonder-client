import type { QuotaResponse } from "@yonder/protocol";
import { MembershipMark, Segmented } from "@yonder/ui-components";
import { Overlay, PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ChartNoAxesColumn, Check, CirclePlus, WalletCards } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { PaymentReminder } from "./quota-payment.tsx";
import { cycleTime, resetLabel, share } from "./quota-share.ts";
import { PointsCheckout, PointsWallet } from "./quota-wallet.tsx";
import "./quota-membership.css";

type Catalog = NonNullable<QuotaResponse["membership"]>;

export function QuotaMembership({
	quota,
	catalog,
	reserved,
	onOpen,
	children,
}: {
	quota: QuotaResponse;
	catalog: Catalog;
	reserved: boolean;
	onOpen: (page: string) => void;
	children: (navigate: (page: string) => void) => ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const [selected, select] = useState<string>(catalog.wallet?.tier ?? "pro");
	const [view, setView] = useState<"plan" | "packs" | "usage" | null>(null);
	const active = catalog.wallet?.tier ?? "free";
	const lower = (tier: string) =>
		["free", "plus", "pro", "max"].indexOf(tier) < ["free", "plus", "pro", "max"].indexOf(active);
	const plan =
		catalog.plans.find(({ id }) => id === selected && !lower(id)) ??
		catalog.plans.find(({ id }) => id === active) ??
		catalog.plans[0];
	const daily = quota.pools.main.daily;
	if (!plan || !daily) return null;
	const period = (option: Catalog["plans"][number]) =>
		t(option.dailyPoints !== undefined ? "me.quota.membership.dailyPoints" : "me.quota.membership.monthlyPoints", {
			points: (option.dailyPoints ?? option.monthlyPoints).toLocaleString(locale),
		});
	const current = plan.id === catalog.wallet?.tier;
	const renew = current && plan.id !== "free";
	const upgrade = active !== "free" && !current && !lower(plan.id);
	const activeDaily = catalog.wallet?.daily?.granted;
	const renewalChanged =
		renew && activeDaily !== undefined && plan.dailyPoints !== undefined && activeDaily !== plan.dailyPoints;
	const prior = catalog.plans[catalog.plans.indexOf(plan) - 1];
	const extra = (option: Catalog["plans"][number]) =>
		option.dailyPoints !== undefined && option.monthlyPoints > 0
			? t("me.quota.membership.extraPoints", { points: option.monthlyPoints.toLocaleString(locale) })
			: undefined;
	const title = t(
		view === "packs"
			? "me.quota.membership.topup"
			: view === "usage"
				? "me.quota.membership.usage"
				: "me.quota.membership.compare",
	);
	const tools = (
		<div className="membership-tools">
			{(catalog.wallet || catalog.packs.length > 0) && (
				<button type="button" onClick={() => setView("packs")}>
					<CirclePlus size={20} strokeWidth={1.75} aria-hidden />
					{t("me.quota.membership.topup")}
				</button>
			)}
			{(!catalog.wallet || Boolean(quota.resetCards?.items.length)) && (
				<button type="button" onClick={() => onOpen("cards")}>
					<WalletCards size={20} strokeWidth={1.75} aria-hidden />
					{t("me.quota.membership.cards")}
				</button>
			)}
			<button type="button" onClick={() => setView("usage")}>
				<ChartNoAxesColumn size={20} strokeWidth={1.75} aria-hidden />
				{t("me.quota.membership.usage")}
			</button>
		</div>
	);
	return (
		<div className="membership-page" data-tier={plan.id}>
			<PageFrame action={tools} titleAlign="start" width="full">
				<div className="membership-body">
					<div className="membership-picker">
						<h1 className="membership-logo">
							<span className="sr-only">{t(`me.quota.membership.${plan.id}`)}</span>
							<MembershipMark tier={plan.id} />
						</h1>
						<p className="membership-tagline">{t(`me.quota.membership.subtitle.${plan.id}`)}</p>
						<Segmented
							className="membership-tabs"
							size="lg"
							aria-label={t("me.quota.membership.title")}
							options={catalog.plans.map((option) => ({
								value: option.id,
								disabled: lower(option.id),
								label: (
									<>
										{t(`me.quota.membership.${option.id}`)}
										<span aria-hidden className="membership-tab-points">
											{period(option)}
										</span>
									</>
								),
							}))}
							value={plan.id}
							onChange={select}
						/>
					</div>
					<div className="membership-details">
						<section className="membership-benefits" aria-live="polite">
							<div className="membership-credit">
								<div>
									<span>
										{t(
											plan.dailyPoints !== undefined ? "me.quota.membership.dailyTitle" : "me.quota.membership.monthly",
										)}
									</span>
									<strong>
										{t("me.quota.membership.points", {
											points: (plan.dailyPoints ?? plan.monthlyPoints).toLocaleString(locale),
										})}
									</strong>
								</div>
								<span>
									{t(
										renewalChanged
											? "me.quota.membership.renewPlan"
											: current
												? "me.quota.membership.currentPlan"
												: "me.quota.membership.previewLabel",
									)}
								</span>
							</div>
							<div className="membership-facts">
								{plan.dailyPoints !== undefined ? (
									plan.monthlyPoints > 0 ? (
										<>
											<span>{t("me.quota.membership.offerExtra")}</span>
											<strong>
												{t("me.quota.membership.points", { points: plan.monthlyPoints.toLocaleString(locale) })}
											</strong>
										</>
									) : (
										t("me.quota.membership.dailyHint")
									)
								) : prior?.dailyPoints !== undefined ? (
									t("me.quota.membership.planHint")
								) : prior ? (
									<>
										<span>{t("me.quota.membership.increase", { name: t(`me.quota.membership.${prior.id}`) })}</span>
										<strong>
											{t("me.quota.membership.points", {
												points: (plan.monthlyPoints - prior.monthlyPoints).toLocaleString(locale),
											})}
										</strong>
									</>
								) : (
									t("me.quota.membership.same")
								)}
							</div>
							<div className="membership-shared">
								<strong>{t("me.quota.membership.autoModel")}</strong>
								<p>{t(`me.quota.membership.serviceExamples.${plan.id}`)}</p>
							</div>
							{current && catalog.wallet?.expiresAt && (
								<p className="text-caption mt-[var(--spacing-2)]">
									{t("me.quota.expires", { date: cycleTime(catalog.wallet.expiresAt, locale) })}
								</p>
							)}
							{current &&
								catalog.wallet?.paused?.map((period) => (
									<p className="text-caption" key={period.startsAt}>
										{t("me.quota.membership.resumeTier", {
											tier: t(`me.quota.membership.${period.tier}`),
											start: cycleTime(period.startsAt, locale),
											end: cycleTime(period.expiresAt, locale),
										})}
									</p>
								))}
						</section>
						<button className="membership-action" type="button" onClick={() => setView("plan")}>
							{renew
								? t("me.quota.membership.renew", { name: t(`me.quota.membership.${plan.id}`) })
								: upgrade
									? t("me.quota.membership.upgrade", { name: t(`me.quota.membership.${plan.id}`) })
									: t("me.quota.membership.compare")}
						</button>
						{!view && catalog.checkout === "alipay" && <PaymentReminder />}
					</div>
				</div>
			</PageFrame>
			<Overlay
				mode={mode}
				open={view !== null}
				title={title}
				size="small"
				mobilePresentation={view === "usage" ? "tall-sheet" : "sheet"}
				closeLabel={t("app.close")}
				onClose={() => setView(null)}
			>
				<div className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-5)]">
					{view === "packs" && catalog.wallet ? (
						<PointsCheckout checkout={catalog.checkout} />
					) : view === "usage" ? (
						<>
							{catalog.wallet ? (
								<PointsWallet
									wallet={catalog.wallet}
									dailyPoints={
										catalog.wallet.tier === "free"
											? catalog.plans.find((option) => option.id === "free")?.dailyPoints
											: activeDaily
									}
								/>
							) : (
								<div>
									<p className="text-body">
										{t(reserved && daily.remaining > 0 ? "me.quota.reservedLeft" : "me.quota.todayLeft")}{" "}
										<strong className="tabular-nums">{share(daily.remaining, daily.granted, locale)}</strong>
									</p>
									<p className="text-caption text-[var(--color-text-secondary)]">{resetLabel(quota, locale, t)}</p>
									{daily.remaining <= 0 && quota.pools.main.remaining > 0 ? (
										<p className="text-caption">{t("me.quota.usingExtra")}</p>
									) : null}
								</div>
							)}
							{children((page) => {
								setView(null);
								onOpen(page);
							})}
						</>
					) : (
						<>
							<p className="text-body">
								{t(
									view === "packs"
										? "me.quota.membership.packInfo"
										: catalog.wallet
											? plan.id === "free"
												? "me.quota.membership.planHint"
												: upgrade
													? "me.quota.membership.upgradeHint"
													: renewalChanged
														? "me.quota.membership.changedRenewHint"
														: renew
															? "me.quota.membership.renewHint"
															: "me.quota.membership.paidTerms"
											: "me.quota.membership.same",
									{ activeDaily },
								)}
							</p>
							{view === "packs" ? (
								<ul className="flex flex-wrap gap-[var(--spacing-3)]">
									{catalog.packs.map(({ points }) => (
										<li className="text-body tabular-nums" key={points}>
											{t("me.quota.membership.points", { points: points.toLocaleString(locale) })}
										</li>
									))}
								</ul>
							) : (
								<div className="membership-compare">
									{catalog.plans.map((option) => (
										<button
											key={option.id}
											type="button"
											aria-pressed={option.id === plan.id}
											disabled={lower(option.id)}
											onClick={() => {
												select(option.id);
												if (!catalog.wallet) setView(null);
											}}
										>
											<span>{t(`me.quota.membership.${option.id}`)}</span>
											<strong className="text-end tabular-nums">
												{period(option)}
												{extra(option) && (
													<span className="block text-caption font-normal text-[var(--color-text-secondary)]">
														{extra(option)}
													</span>
												)}
											</strong>
											<Check
												aria-hidden
												size={16}
												strokeWidth={1.75}
												className={option.id === plan.id ? "" : "invisible"}
											/>
										</button>
									))}
								</div>
							)}
							{view === "plan" && active !== "free" && (
								<p className="text-caption text-[var(--color-text-secondary)]">{t("me.quota.membership.lowerLater")}</p>
							)}
							{catalog.wallet && plan.id !== "free" ? (
								lower(plan.id) ? (
									<p className="text-caption">{t("me.quota.membership.switchLater")}</p>
								) : (
									<PointsCheckout
										checkout={catalog.checkout}
										key={plan.id}
										plan={plan.id}
										dailyPoints={plan.dailyPoints}
									/>
								)
							) : catalog.wallet ? null : (
								<p className="text-caption text-[var(--color-text-secondary)]">{t("me.quota.membership.preview")}</p>
							)}
						</>
					)}
				</div>
			</Overlay>
		</div>
	);
}
