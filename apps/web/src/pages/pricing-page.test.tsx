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

test.each(["zh-CN", "en"] as const)("public points guide explains reset, renewal and upgrade limits (%s)", (locale) => {
	const { getByRole } = render(
		<I18nextProvider i18n={createI18n(locale)}>
			<PricingPage />
		</I18nextProvider>,
	);
	const guide = getByRole("main");
	expect(guide).toHaveTextContent(
		locale === "zh-CN" ? "原方案剩余天数暂停" : "remaining time on the prior plan resumes",
	);
	expect(guide).toHaveTextContent(locale === "zh-CN" ? "使用记录" : "Usage history");
	expect(guide).toHaveTextContent(locale === "zh-CN" ? "重置卡" : "reset card");
	expect(guide).toHaveTextContent(locale === "zh-CN" ? "卡片面额" : "card value");
	expect(guide).toHaveTextContent(locale === "zh-CN" ? "同档续费" : "Renewing the same plan");
	expect(guide).toHaveTextContent("04:00");
	expect(guide).toHaveTextContent("30");
	expect(guide.textContent?.replace(/04:00|30/g, "")).not.toMatch(/\d|¥|￥|费率|价格|token|yuan/i);
});
