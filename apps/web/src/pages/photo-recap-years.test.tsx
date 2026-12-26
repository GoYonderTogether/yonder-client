// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it } from "vitest";
import { YearBreakdown, yearContrast } from "./photo-recap-years.tsx";

const years = [
	{ year: "2023", total: 120, active: 12, peak: 10 },
	{ year: "2024", total: 180, active: 12, peak: 15 },
];

const months = [
	...Array.from({ length: 12 }, (_, i) => ({
		month: `2023-${String(i + 1).padStart(2, "0")}`,
		photos: 10,
		videos: 0,
		screenshots: 0,
	})),
	...Array.from({ length: 12 }, (_, i) => ({
		month: `2024-${String(i + 1).padStart(2, "0")}`,
		photos: 15,
		videos: 0,
		screenshots: 8,
	})),
];

describe("photo-recap-years", () => {
	it("returns contrast when excluding screenshots reverses the order", () => {
		expect(yearContrast(years, months, true)).toBeTruthy();
	});

	it("returns null when screenshots are missing, months are short, or no reversal", () => {
		const missingScreenshots = months.map(({ screenshots: _, ...rest }) => rest);
		const noReversal = months.map((m) => (m.month.startsWith("2024-") ? { ...m, screenshots: 1 } : m));

		expect(yearContrast(years, missingScreenshots, true)).toBeNull();
		expect(yearContrast(years, months.slice(0, 12), true)).toBeNull();
		expect(yearContrast(years, noReversal, true)).toBeNull();
	});

	it.each([true, false])("keeps the comparison text and four emphasized values for zh=%s", (zh) => {
		const { container } = render(
			<I18nextProvider i18n={createI18n(zh ? "zh-CN" : "en")}>
				<YearBreakdown years={years} months={months} zh={zh} />
			</I18nextProvider>,
		);
		const comparison = container.querySelector(".rs-years-contrast");
		expect(comparison?.textContent).toBe(yearContrast(years, months, zh)?.detail);
		expect(comparison?.querySelectorAll("strong")).toHaveLength(4);
	});
	it("updates YearBreakdown after clicking the excluding-screenshots toggle", () => {
		const { container } = render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<YearBreakdown years={years} months={months} zh={true} />
			</I18nextProvider>,
		);

		fireEvent.click(screen.getByRole("button", { name: /不含截图/ }));
		expect(container.textContent).toContain("84");
	});
});
