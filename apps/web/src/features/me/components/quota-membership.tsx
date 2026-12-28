import type { QuotaResponse } from "@yonder/protocol";
import { Segmented } from "@yonder/ui-components";
import { Overlay, PageFrame, useShellChrome } from "@yonder/ui-shell";
import { ChartNoAxesColumn, Check, CreditCard, WalletCards } from "lucide-react";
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
	const points = plan.monthlyPoints.toLocaleString(locale);
	const name = t(`me.quota.membership.${plan.id}`);
	const prior = catalog.plans[catalog.plans.indexOf(plan) - 1];
	const base = catalog.plans.find((item) => item.id === "free")?.monthlyPoints;
	const examples = t(`me.quota.membership.examples.${plan.id}`, { returnObjects: true }) as string[];
	const benefits = [
		plan.id !== "free" && base
			? t("me.quota.membership.more", {
					ratio: (plan.monthlyPoints / base).toLocaleString(locale, { maximumFractionDigits: 2 }),
				})
			: t("me.quota.membership.budget", { points }),
		...examples,
	];
	const tools = (
		<div className="membership-tools">
			{catalog.packs.length > 0 && (
				<button type="button" onClick={() => setView("packs")}>
					<CreditCard size={17} aria-hidden />
					{t("me.quota.membership.topup")}
				</button>
			)}
			<button type="button" onClick={onCards}>
				<WalletCards size={17} aria-hidden />
				{t("me.quota.membership.cards")}
			</button>
			<button type="button" onClick={() => setView("usage")}>
				<ChartNoAxesColumn size={17} aria-hidden />
				{t("me.quota.membership.usage")}
			</button>
		</div>
	);
	return (
		<div className="membership-page" data-tier={plan.id}>
			<PageFrame action={tools} titleAlign="start" width="full">
				<div className="membership-body">
					<h1 className="membership-logo">
						<span className="sr-only">{name}</span>
						<MembershipMark tier={plan.id} />
					</h1>
					<p className="membership-tagline">{t("me.quota.membership.subtitle")}</p>
					<Segmented
						className="membership-tabs"
						size="lg"
						aria-label={t("me.quota.membership.title")}
						options={catalog.plans.map(({ id }) => ({ value: id, label: t(`me.quota.membership.${id}`) }))}
						value={plan.id}
						onChange={select}
					/>
					<section className="membership-benefits" aria-live="polite">
						<div className="membership-credit">
							<strong>{points}</strong>
							<span>{t("me.quota.membership.monthly")}</span>
						</div>
						<p>
							{prior
								? t("me.quota.membership.includes", { tier: t(`me.quota.membership.${prior.id}`) })
								: t("me.quota.membership.title")}
						</p>
						<ul>
							{benefits.map((text) => (
								<li key={text}>
									{text}
									<Check size={18} aria-hidden />
								</li>
							))}
						</ul>
					</section>
					<button className="membership-action" type="button" onClick={() => setView("plan")}>
						{plan.priceFen
							? t("me.quota.membership.view", { name, price: money(plan.priceFen) })
							: t("me.quota.membership.details")}
					</button>
				</div>
			</PageFrame>
			<Overlay
				mode={mode}
				open={view !== null}
				title={t(
					view === "packs"
						? "me.quota.membership.topup"
						: view === "usage"
							? "me.quota.membership.usage"
							: "me.quota.membership.title",
				)}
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
							{view === "packs" ? (
								catalog.packs.map((pack) => (
									<div key={pack.points} className="flex justify-between text-body">
										<span>{t("me.quota.membership.points", { points: pack.points.toLocaleString(locale) })}</span>
										<strong>{money(pack.priceFen)}</strong>
									</div>
								))
							) : (
								<div className="flex flex-wrap justify-between gap-[var(--spacing-2)] text-body">
									<span>{t("me.quota.membership.offer", { name, points })}</span>
									<strong>{t("me.quota.membership.price", { price: money(plan.priceFen) })}</strong>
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
