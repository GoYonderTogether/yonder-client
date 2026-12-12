import { createInstance, type I18n, type Locale } from "./locale.ts";
import { landingEn, landingPageEn } from "./locales/landing-page-en.ts";
import { landingPageZhCN, landingZhCN } from "./locales/landing-page-zh-CN.ts";
import { memoryMessagesEn } from "./locales/memory-en.ts";
import { memoryMessagesZhCN } from "./locales/memory-zh-CN.ts";

export { isLocale, resolveLocale } from "./locale.ts";

const app = { name: "Yonder" };
const names = { zhCN: "中文", en: "English" };

export const landingResources = {
	en: {
		translation: {
			app: { ...app, close: "Close" },
			memory: memoryMessagesEn,
			landing: landingEn,
			landingPage: landingPageEn,
			common: { language: "Language", locale: names },
		},
	},
	"zh-CN": {
		translation: {
			app: { ...app, close: "关闭" },
			memory: memoryMessagesZhCN,
			landing: landingZhCN,
			landingPage: landingPageZhCN,
			common: { language: "语言", locale: names },
		},
	},
};

/** The public landing owns its copy, sharing the timeline dictionary with the app. */
export function createLandingI18n(locale: Locale): I18n {
	return createInstance(locale, landingResources);
}
