import { Segmented } from "@yonder/ui-components";
import { useLocalePreference, useTheme } from "@yonder/ui-data";
import { isLocale, LOCALES } from "@yonder/ui-i18n";
import { isThemeChoice, THEME_CHOICES } from "@yonder/ui-tokens";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export function GeneralSection({ children }: { children?: ReactNode }) {
	const { t } = useTranslation();
	const theme = useTheme();
	const locale = useLocalePreference();
	return (
		<div className="flex flex-col gap-[var(--spacing-6)]">
			<div className="flex flex-wrap items-center justify-between gap-[var(--spacing-3)]">
				<h2 className="text-body">{t("common.appearance")}</h2>
				<Segmented
					raised
					aria-label={t("common.appearance")}
					value={theme.choice}
					options={THEME_CHOICES.map((value) => ({ value, label: t(`common.theme.${value}`) }))}
					onChange={(value) => {
						if (isThemeChoice(value)) theme.setChoice(value);
					}}
				/>
			</div>
			<div className="flex flex-wrap items-center justify-between gap-[var(--spacing-3)]">
				<h2 className="text-body">{t("common.language")}</h2>
				<Segmented
					raised
					aria-label={t("common.language")}
					value={locale.locale}
					options={LOCALES.map((value) => ({
						value,
						label: t(value === "zh-CN" ? "common.locale.zhCN" : "common.locale.en"),
					}))}
					onChange={(value) => {
						if (isLocale(value)) locale.setLocale(value);
					}}
				/>
			</div>
			{children}
		</div>
	);
}
