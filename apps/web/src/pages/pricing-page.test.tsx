// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { PricingPage } from "./pricing-page.tsx";

vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useLocalePreference: () => ({ locale: "zh-CN", setLocale: vi.fn() }),
}));

test.each(["zh-CN", "en"] as const)("public points guide separates plan previews from actual usage (%s)", (locale) => {
	const { getByRole } = render(
		<I18nextProvider i18n={createI18n(locale)}>
			<PricingPage />
		</I18nextProvider>,
	);
	const guide = getByRole("main");
	expect(guide).toHaveTextContent(
		locale === "zh-CN" ? "切换方案不会改变你的可用额度" : "leaves your available quota unchanged",
	);
	expect(guide).toHaveTextContent(locale === "zh-CN" ? "使用记录" : "Usage history");
	expect(guide).toHaveTextContent(locale === "zh-CN" ? "重置卡" : "reset card");
	expect(guide).not.toHaveTextContent(/\d|¥|￥|费率|价格|token|yuan|price/i);
});
