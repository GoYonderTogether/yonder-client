import type { QuotaConfigResponse, QuotaPool, RateCardResponse } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useLocalePreference, useQuotaConfig, useQuotaRates } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";
import { PublicLayout } from "../features/landing/index.ts";
import { exampleShare, share } from "../features/me/components/quota-share.ts";
import "./pricing-page.css";

const POOL_ORDER: QuotaPool[] = ["main", "background", "coding", "external", "tools"];

function quotaAmount(value: number, locale: string) {
	return new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(value);
}

/**
 * The full price list, reachable signed out the way the legal pages are. Every figure comes from
 * the published catalog and the published rate card — this page holds no number of its own — and
 * no vendor or model id appears on it (额度方案 第十一节).
 */
export function PricingPage() {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const language = useLocalePreference();
	const config = useQuotaConfig();
	const rates = useQuotaRates();
	return (
		<PublicLayout homeLink {...language}>
			<main className="pricing-main">
				<h1>{t("pricing.title")}</h1>
				{config.isError || rates.isError ? (
					<Button
						variant="link"
						onClick={() => {
							void config.refetch();
							void rates.refetch();
						}}
					>
						{t("pricing.loadFailed")} {t("pricing.retry")}
					</Button>
				) : !config.data || !rates.data ? (
					<p role="status">{t("app.loading")}</p>
				) : (
					<PricingBody config={config.data} rates={rates.data} locale={locale} />
				)}
			</main>
		</PublicLayout>
	);
}

function PricingBody({
	config,
	rates,
	locale,
}: {
	config: QuotaConfigResponse;
	rates: RateCardResponse;
	locale: string;
}) {
	const { t } = useTranslation();
	const allowance = config.daily ?? config.monthly;
	return (
		<>
			<p className="pricing-lead">{t("pricing.providerNote")}</p>
			<section className="pricing-section">
				<h2>{t("pricing.modelTitle")}</h2>
				<p className="pricing-note">{t(config.daily ? "pricing.dailyExample" : "pricing.monthlyExample")}</p>
				<div className="pricing-table">
					<table>
						<caption className="sr-only">{t("pricing.modelTitle")}</caption>
						<thead>
							<tr>
								<th scope="col">{t("pricing.tier")}</th>
								<th scope="col">{t("pricing.exampleCost")}</th>
							</tr>
						</thead>
						<tbody>
							{rates.items.map((item) => (
								<tr key={item.name}>
									<th scope="row">{item.name}</th>
									<td>{exampleShare(item, allowance.main, locale)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
				<details className="pricing-raw">
					<summary>{t("pricing.details")}</summary>
					<p className="pricing-note">{t("pricing.modelNote")}</p>
					<div className="pricing-pools">
						{rates.items.map((item) => (
							<div className="pricing-pool" key={item.name}>
								<h3>{item.name}</h3>
								<dl>
									{(["input", "output", "cacheWrite", "cacheRead"] as const).map((key) => (
										<div className="contents" key={key}>
											<dt>{t(`pricing.${key}`)}</dt>
											<dd>{quotaAmount(item[key], locale)}</dd>
										</div>
									))}
								</dl>
							</div>
						))}
					</div>
					<p className="pricing-note">{t("pricing.conversion", { quota: quotaAmount(rates.quotaPerYuan, locale) })}</p>
				</details>
			</section>
			{Object.keys(config.toolUnits ?? {}).length ? (
				<section className="pricing-section">
					<h2>{t("pricing.toolsTitle")}</h2>
					<div className="pricing-table">
						<table>
							<caption className="sr-only">{t("pricing.toolsTitle")}</caption>
							<thead>
								<tr>
									<th scope="col">{t("pricing.tool")}</th>
									<th scope="col">{t("pricing.perCall")}</th>
								</tr>
							</thead>
							<tbody>
								{Object.entries(config.toolUnits ?? {}).map(([key, unit]) => (
									<tr key={key}>
										<th scope="row">{unit.name}</th>
										<td>{share(unit.price, allowance.tools, locale, 4)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</section>
			) : null}

			<section className="pricing-section">
				<h2>{t("pricing.grantsTitle")}</h2>
				<div className="pricing-pools">
					{POOL_ORDER.filter((pool) => pool in config.signup).map((pool) => (
						<div className="pricing-pool" key={pool}>
							<h3>{t(`me.quota.pools.${pool}`)}</h3>
							<p>{t(`pricing.purpose.${pool}`)}</p>
							<details className="pricing-raw">
								<summary>{t("pricing.grantDetails")}</summary>
								<dl>
									<dt>{t("pricing.signup")}</dt>
									<dd>{quotaAmount(config.signup[pool], locale)}</dd>
									<dt>{t(config.daily ? "pricing.daily" : "pricing.monthly")}</dt>
									<dd>{quotaAmount(allowance[pool], locale)}</dd>
								</dl>
							</details>
							{pool !== "main" ? <p className="pricing-note">{overflowSentence(config, pool, locale, t)}</p> : null}
						</div>
					))}
				</div>
				<p className="pricing-note">{t("pricing.allowanceNote")}</p>
			</section>

			<section className="pricing-section">
				<h2>{t("pricing.inviteTitle")}</h2>
				<p>
					{t("pricing.inviteRule", {
						inviter: share(config.invite.inviter, allowance.main, locale, 4),
						invitee: share(config.invite.invitee, allowance.main, locale, 4),
						maxInvites: config.invite.maxInvites,
					})}
				</p>
			</section>
		</>
	);
}

/** One pool's overflow rule, in the catalog's own numbers. */
function overflowSentence(
	config: QuotaConfigResponse,
	pool: QuotaPool,
	locale: string,
	t: ReturnType<typeof useTranslation>["t"],
): string {
	const rule = config.rules[pool];
	if (!rule.overflow) return t("pricing.overflowNo");
	if (rule.floor === null) return t("pricing.noFloor", { rate: rule.rate });
	return t("pricing.overflowYes", {
		rate: rule.rate,
		floor: share(rule.floor, (config.daily ?? config.monthly).main, locale, 4),
	});
}
