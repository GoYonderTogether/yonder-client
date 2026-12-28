import type { QuotaResponse } from "@yonder/protocol";
import { Segmented } from "@yonder/ui-components";
import { Overlay, PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ChartNoAxesColumn, Check, CirclePlus, WalletCards } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { MembershipMark } from "./membership-mark.tsx";
import { resetLabel, share } from "./quota-share.ts";
import "./quota-membership.css";

type Catalog = NonNullable<QuotaResponse["membership"]>;

export function QuotaMembership({
	quota,
	catalog,
	reserved,
	onCards,
	children,
}: {
	quota: QuotaResponse;
	catalog: Catalog;
	reserved: boolean;
	onCards: () => void;
	children: ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const [selected, select] = useState("pro");
	const [view, setView] = useState<"plan" | "packs" | "usage" | null>(null);
	const plan = catalog.plans.find(({ id }) => id === selected) ?? catalog.plans[0];
	const daily = quota.pools.main.daily;
	if (!plan || !daily) return null;
	const money = (fen: number) =>
		new Intl.NumberFormat(locale, {
			style: "currency",
			currency: "CNY",
			currencyDisplay: "narrowSymbol",
			minimumFractionDigits: fen % 100 ? 2 : 0,
		}).format(fen / 100);
	const unit = (fen: number, points: number) =>
		points > 0 && fen > 0 ? money(Math.round((1000 * fen) / points)) : "—";
	const monthly = (fen: number) => t("me.quota.membership.price", { price: money(fen) });
	const free = catalog.plans.find((item) => item.id === "free")?.monthlyPoints;
	const prior = catalog.plans[catalog.plans.indexOf(plan) - 1];
	const title = t(
		view === "packs"
			? "me.quota.membership.topup"
			: view === "usage"
				? "me.quota.membership.usage"
				: "me.quota.membership.compare",
	);
	const tools = (
		<div className="membership-tools">
			{catalog.packs.length > 0 && (
				<button type="button" onClick={() => setView("packs")}>
					<CirclePlus size={20} strokeWidth={1.75} aria-hidden />
					{t("me.quota.membership.topup")}
				</button>
			)}
			<button type="button" onClick={onCards}>
				<WalletCards size={20} strokeWidth={1.75} aria-hidden />
				{t("me.quota.membership.cards")}
			</button>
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
							options={catalog.plans.map(({ id, priceFen }) => ({
								value: id,
								label: (
									<>
										{t(`me.quota.membership.${id}`)}
										<span aria-hidden className="membership-tab-price">
											{monthly(priceFen)}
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
									<span>{t("me.quota.membership.monthly")}</span>
									<strong>{plan.monthlyPoints.toLocaleString(locale)}</strong>
								</div>
								<span>{t("me.quota.membership.previewLabel")}</span>
							</div>
							<dl className="membership-facts">
								{prior && (
									<>
										<div>
											<dt>{t("me.quota.membership.increase", { name: t(`me.quota.membership.${prior.id}`) })}</dt>
											<dd>
												{t("me.quota.membership.points", {
													points: (plan.monthlyPoints - prior.monthlyPoints).toLocaleString(locale),
												})}
											</dd>
										</div>
										<div>
											<dt>{t("me.quota.membership.change")}</dt>
											<dd>{money(plan.priceFen - prior.priceFen)}</dd>
										</div>
									</>
								)}
								{plan.priceFen > 0 ? (
									<div>
										<dt>{t("me.quota.membership.unit")}</dt>
										<dd>{unit(plan.priceFen, plan.monthlyPoints)}</dd>
									</div>
								) : (
									<div>
										<dt>{t("me.quota.membership.priceHeading")}</dt>
										<dd>{money(plan.priceFen)}</dd>
									</div>
								)}
								{plan.priceFen > 0 && free !== undefined && free > 0 && (
									<div>
										<dt>{t("me.quota.membership.ratio")}</dt>
										<dd>
											{t("me.quota.membership.multiple", {
												amount: (plan.monthlyPoints / free).toLocaleString(locale, { maximumFractionDigits: 2 }),
											})}
										</dd>
									</div>
								)}
							</dl>
							<div className="membership-shared">
								<strong>{t("me.quota.membership.shared")}</strong>
								<p>{t("me.quota.membership.common")}</p>
							</div>
						</section>
						<button className="membership-action" type="button" onClick={() => setView("plan")}>
							{t("me.quota.membership.compare")} · {monthly(plan.priceFen)}
						</button>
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
					{view === "usage" ? (
						<>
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
							{children}
						</>
					) : (
						<>
							<p className="text-body">
								{t(view === "packs" ? "me.quota.membership.packInfo" : "me.quota.membership.same")}
							</p>
							{view === "packs" ? (
								catalog.packs.map((pack) => (
									<div key={pack.points} className="flex items-center justify-between gap-[var(--spacing-3)] text-body">
										<div>
											<span>{t("me.quota.membership.points", { points: pack.points.toLocaleString(locale) })}</span>
											<p className="text-caption text-[var(--color-text-secondary)]">
												{t("me.quota.membership.perThousand", { price: unit(pack.priceFen, pack.points) })}
											</p>
										</div>
										<strong>{money(pack.priceFen)}</strong>
									</div>
								))
							) : (
								<div className="membership-compare">
									{catalog.plans.map((option) => (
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
											<span>
												{t("me.quota.membership.points", { points: option.monthlyPoints.toLocaleString(locale) })}
												{option.priceFen > 0 && (
													<small>
														{t("me.quota.membership.perThousand", {
															price: unit(option.priceFen, option.monthlyPoints),
														})}
													</small>
												)}
											</span>
											<strong>{monthly(option.priceFen)}</strong>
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
							<p className="text-caption text-[var(--color-text-secondary)]">{t("me.quota.membership.preview")}</p>
						</>
					)}
				</div>
			</Overlay>
		</div>
	);
}
