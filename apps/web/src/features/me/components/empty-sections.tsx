import { ListGroup, Segmented } from "@yonder/ui-components";
import { useLocalePreference, useTheme } from "@yonder/ui-data";
import { isLocale, LOCALES } from "@yonder/ui-i18n";
import { isThemeChoice, THEME_CHOICES } from "@yonder/ui-tokens";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ThemePreview } from "./theme-preview.tsx";
import "./general-settings.css";

export function GeneralSection({ children }: { children?: ReactNode }) {
	const { t } = useTranslation();
	const theme = useTheme();
	const locale = useLocalePreference();
	return (
		<div className="flex flex-col gap-[var(--spacing-6)]">
			<ListGroup title={t("common.visualStyle")}>
				<li data-settings-row="" className="general-setting">
					<div>
						<h3>{t("common.colorMode")}</h3>
						<p>{t("common.colorModeHint")}</p>
					</div>
					<Segmented
						size="tiles"
						className="theme-choices"
						aria-label={t("common.appearance")}
						value={theme.choice}
						options={THEME_CHOICES.map((value) => ({
							value,
							label: (
								<span className="theme-tile" title={t(`common.theme.${value}`)}>
									<ThemePreview choice={value} />
									{theme.choice === value && <Check aria-hidden className="theme-check" />}
									<span className="sr-only">{t(`common.theme.${value}`)}</span>
								</span>
							),
						}))}
						onChange={(value) => {
							if (isThemeChoice(value)) theme.setChoice(value);
						}}
					/>
				</li>
				<li data-settings-row="" className="general-setting">
					<div>
						<h3>{t("common.language")}</h3>
						<p>{t("common.languageHint")}</p>
					</div>
					<div className="language-choice">
						<select
							aria-label={t("common.language")}
							value={locale.locale}
							onChange={({ currentTarget }) => {
								if (isLocale(currentTarget.value)) locale.setLocale(currentTarget.value);
							}}
						>
							{LOCALES.map((value) => (
								<option key={value} value={value}>
									{t(value === "zh-CN" ? "common.locale.zhCN" : "common.locale.en")}
								</option>
							))}
						</select>
						<ChevronDown aria-hidden size={16} />
					</div>
				</li>
			</ListGroup>
			{children}
		</div>
	);
}
