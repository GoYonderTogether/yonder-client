import { createInstance, type I18n, type Locale } from "./locale.ts";
import { en } from "./locales/en.ts";
import { zhCN } from "./locales/zh-CN.ts";

export const resources = {
	en: { translation: en },
	"zh-CN": { translation: zhCN },
} as const;

export function createI18n(locale: Locale): I18n {
	return createInstance(locale, resources);
}
