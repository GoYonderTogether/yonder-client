import { ListGroup, ListOption } from "@yonder/ui-components";
import { useLocalePreference, useTheme } from "@yonder/ui-data";
import { STYLE_CHOICES, THEME_CHOICES } from "@yonder/ui-tokens";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";

/** 通用: language and appearance, as checkmark lists — the iOS pattern for "pick one". */
export function GeneralSection({ children }: { children?: ReactNode }) {
	const { t } = useTranslation();
	const theme = useTheme();
	const locale = useLocalePreference();
	const id = useId();

	return (
		<div className="flex flex-col gap-[var(--spacing-6)]">
			<fieldset aria-label={t("common.appearance")} className="min-w-0">
				<ListGroup title={t("common.appearance")}>
					{THEME_CHOICES.map((option) => (
						<ListOption
							key={option}
							value={option}
							name={`${id}-theme`}
							checked={theme.choice === option}
							onSelect={() => theme.setChoice(option)}
							title={t(`common.theme.${option}`)}
						/>
					))}
				</ListGroup>
			</fieldset>
			<fieldset aria-label={t("common.style.title")} className="min-w-0">
				<ListGroup title={t("common.style.title")}>
					{STYLE_CHOICES.map((option) => (
						<ListOption
							key={option}
							value={option}
							name={`${id}-style`}
							checked={theme.style === option}
							onSelect={() => theme.setStyle(option)}
							title={t(`common.style.${option}`)}
						/>
					))}
				</ListGroup>
			</fieldset>
			<fieldset aria-label={t("common.language")} className="min-w-0">
				<ListGroup title={t("common.language")}>
					{(["zh-CN", "en"] as const).map((option) => (
						<ListOption
							key={option}
							value={option}
							name={`${id}-locale`}
							checked={locale.locale === option}
							onSelect={() => locale.setLocale(option)}
							title={option === "zh-CN" ? t("common.locale.zhCN") : t("common.locale.en")}
						/>
					))}
				</ListGroup>
			</fieldset>
			{children}
		</div>
	);
}
