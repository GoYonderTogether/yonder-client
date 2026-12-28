import { useLocalePreference } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";
import { PublicLayout } from "../features/landing/index.ts";
import "./pricing-page.css";

export function PricingPage() {
	const { t } = useTranslation();
	const language = useLocalePreference();
	return (
		<PublicLayout homeLink {...language}>
			<main className="pricing-main">
				<h1>{t("pricing.title")}</h1>
				<p className="pricing-lead">{t("pricing.preview")}</p>
				<section className="pricing-section">
					<h2>{t("pricing.usageTitle")}</h2>
					<p>{t("pricing.usage")}</p>
				</section>
				<section className="pricing-section">
					<h2>{t("pricing.balanceTitle")}</h2>
					<p>{t("pricing.balance")}</p>
				</section>
				<section className="pricing-section">
					<h2>{t("pricing.refillTitle")}</h2>
					<p>{t("pricing.refill")}</p>
				</section>
				<section className="pricing-section">
					<h2>{t("pricing.subscriptionTitle")}</h2>
					<p>{t("pricing.subscription")}</p>
				</section>
				<section className="pricing-section">
					<h2>{t("pricing.upgradeTitle")}</h2>
					<p>{t("pricing.upgrade")}</p>
				</section>
			</main>
		</PublicLayout>
	);
}
