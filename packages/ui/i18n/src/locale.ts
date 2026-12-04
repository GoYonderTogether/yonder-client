import type { Resource } from "i18next";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";

export type Locale = "zh-CN" | "en";
export const LOCALES: readonly Locale[] = ["zh-CN", "en"];
export const DEFAULT_LOCALE: Locale = "en";

export function isLocale(value: unknown): value is Locale {
	return value === "zh-CN" || value === "en";
}

/** `zh`, `zh-CN`, `zh-Hans-CN` all mean Chinese; everything else means English. */
export function resolveLocale(input: string | null | undefined): Locale {
	if (!input) return DEFAULT_LOCALE;
	const normalised = input.trim().toLowerCase();
	if (normalised === "zh" || normalised.startsWith("zh-") || normalised.startsWith("zh_")) return "zh-CN";
	return "en";
}

/** The `<html lang>` value, which is what CSS `:lang()` and screen readers use. */
export function htmlLang(locale: Locale): string {
	return locale;
}

export type I18n = typeof i18n;

export function createInstance(locale: Locale, resources: Resource): I18n {
	const instance = i18n.createInstance();
	void instance.use(initReactI18next).init({
		resources,
		lng: locale,
		fallbackLng: DEFAULT_LOCALE,
		interpolation: { escapeValue: false },
		returnNull: false,
		// A missing key is reported rather than rendered as a silent empty label.
		saveMissing: false,
		missingKeyHandler: (_languages, _namespace, key) => console.warn(`[i18n] missing key: ${key}`),
	});
	return instance;
}
