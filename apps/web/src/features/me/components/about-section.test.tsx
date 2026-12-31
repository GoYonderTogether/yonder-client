// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";

import { AboutSection } from "./about-section.tsx";

function show(locale: "zh-CN" | "en") {
	return render(
		<I18nextProvider i18n={createI18n(locale)}>
			<AboutSection appVersion="0.3.26120604" onOpenLegal={() => {}} />
		</I18nextProvider>,
	);
}

/** The App filing number must sit in a prominent place and link to the regulator. */
test("about shows the app filing number linking to the registry", () => {
	show("zh-CN");
	expect(screen.getByText("小未")).toBeVisible();
	const filing = screen.getByTestId("about-filing");
	expect(filing).toHaveTextContent("鄂ICP备2026027205号-3A");
	expect(filing).toHaveAttribute("href", "https://beian.miit.gov.cn/");
	expect(screen.getByText("备案编号")).toBeInTheDocument();
});

test("english about keeps the filing number as-is", () => {
	show("en");
	expect(screen.getByText("小未")).toBeVisible();
	const filing = screen.getByTestId("about-filing");
	expect(filing).toHaveTextContent("ICP filing: 鄂ICP备2026027205号-3A");
	expect(filing).toHaveAttribute("href", "https://beian.miit.gov.cn/");
});
