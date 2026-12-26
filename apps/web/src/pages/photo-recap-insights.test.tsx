// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type Insight, RecapChapters, RecapFront } from "./photo-recap-insights.tsx";

afterEach(cleanup);

const HOURS = [1, 2, 0, 0, 1, 3, 5, 9, 14, 18, 22, 27, 39, 31, 26, 21, 19, 24, 30, 28, 20, 14, 8, 4];

const INSIGHTS: Insight[] = [
	{ kind: "away", start: "2024-02-28", end: "2024-03-02", count: 42, extra: 4 },
	{ kind: "days", start: "2024-02-26", end: "2024-03-01", count: 18, extra: 5 },
	{ kind: "away", start: "2028-02-27", end: "2028-03-02", count: 35, extra: 5 },
	{ kind: "days", start: "2028-02-28", end: "2028-03-03", count: 29, extra: 5 },
	{ kind: "return", start: "2024-02-29", end: "2024-03-01", count: 12, extra: 2 },
	{ kind: "change", start: "2024-02-29", end: "2024-03-04", count: 251, extra: 3 },
];

describe("photo-recap-insights", () => {
	it("renders local empty photo slots with leap-day ranges and updates hour readout", () => {
		const props = {
			insights: INSIGHTS,
			zh: true,
			hours: HOURS,
			span: 3,
			total: 387,
		};

		const { container } = render(
			<>
				<button type="button">
					<RecapFront {...props} />
				</button>
				<RecapChapters {...props} />
			</>,
		);

		const frontButton = container.querySelector("button");
		expect(frontButton).not.toBeNull();
		if (!frontButton) return;

		const frontSlots = frontButton.querySelectorAll("img[data-atlas-photo]");
		const allSlots = container.querySelectorAll("img[data-atlas-photo]");
		expect(frontSlots.length).toBeGreaterThan(0);
		expect(allSlots.length).toBeGreaterThan(frontSlots.length);

		allSlots.forEach((img) => {
			expect(img.getAttribute("src") ?? "").toBe("");
		});

		const awaySlots = container.querySelectorAll('img[data-atlas-photo="away"]');
		const daysSlots = container.querySelectorAll('img[data-atlas-photo="days"]');
		expect(awaySlots.length).toBeGreaterThanOrEqual(2);
		expect(daysSlots.length).toBeGreaterThanOrEqual(2);

		[...awaySlots, ...daysSlots].forEach((img) => {
			expect(img.getAttribute("data-from")).toBeTruthy();
			expect(img.getAttribute("data-to")).toBeTruthy();
		});

		const bars = container.querySelectorAll(".atlas-bar");
		expect(bars.length).toBe(24);
		const bar12 = bars.item(12);
		expect(bar12).not.toBeNull();
		fireEvent.click(bar12);

		const hoursVal = container.querySelector(".atlas-hours-val");
		expect(hoursVal).not.toBeNull();
		expect(hoursVal?.textContent ?? "").toContain(String(HOURS[12]));
	});

	it("handles empty photos and empty hours without NaN or empty links", () => {
		const props = {
			insights: [] as Insight[],
			zh: true,
			hours: [] as number[],
			span: 3,
			total: 387,
		};

		const { container } = render(
			<>
				<button type="button">
					<RecapFront {...props} />
				</button>
				<RecapChapters {...props} />
			</>,
		);

		expect(container.textContent ?? "").not.toContain("NaN");

		container.querySelectorAll("a").forEach((anchor) => {
			const href = anchor.getAttribute("href");
			expect(href).toBeTruthy();
			expect((href ?? "").trim().length).toBeGreaterThan(0);
		});
	});
});
