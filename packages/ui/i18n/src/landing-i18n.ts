import { createInstance, type I18n, type Locale } from "./locale.ts";
import { landingEn, landingPageEn } from "./locales/landing-page-en.ts";
import { landingPageZhCN, landingZhCN } from "./locales/landing-page-zh-CN.ts";

/** The public landing owns its copy, without reading the application's translation tables. */
export function createLandingI18n(locale: Locale): I18n {
	const app = { name: "Yonder" };
	const names = { zhCN: "中文", en: "English" };
	return createInstance(locale, {
		en: {
			translation: {
				app,
				landing: landingEn,
				landingPage: landingPageEn,
				common: { language: "Language", locale: names },
			},
		},
		"zh-CN": {
			translation: {
				app,
				landing: landingZhCN,
				landingPage: landingPageZhCN,
				common: { language: "语言", locale: names },
			},
		},
	});
}
