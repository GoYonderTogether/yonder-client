// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { digestLead } from "../memory-day-summary.tsx";
import { DigestSection } from "./digest-sections.tsx";

function show(section: string) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<ol>
				<DigestSection section={section} />
			</ol>
		</I18nextProvider>,
	);
}

test("timestamps retain their precision and untimed observations have no clock or sky", () => {
	const { container } = show("上午 A walk\n\n> Morning light");
	expect(screen.getByText("上午")).toBeVisible();
	for (const time of ["深夜", "半夜"]) {
		expect(show(`${time} A walk`).container.querySelector(".tl-at")).toHaveTextContent(time);
	}
	expect(container.querySelector(".tl-sky")).toBeNull();
	expect(container.querySelector("blockquote")).toHaveTextContent("“Morning light”");
	const untimed = show("Another trail\n\nNo clock.").container;
	expect(untimed.querySelector(".tl-sky, .tl-at")).toBeNull();
});

test("only explicit numeric pairs become figures and ordinary lists expand independently", () => {
	const result = show("9:30 The route\n\n- **8** miles\n- **0** crossings");
	expect(result.container.querySelector(".tl-at")).toHaveTextContent("9:30");
	expect(screen.getByText("0").tagName).toBe("DD");
	const gear = show("Packing\n\n- **1** map\n- Sun hat\n- Socks\n- Compass").container;
	expect(gear.querySelector("dl")).toBeNull();
	const toggle = screen.getByRole("button", { name: "Show 2 more" });
	expect(gear.querySelectorAll("ul li")).toHaveLength(2);
	fireEvent.click(toggle);
	expect(document.getElementById(toggle.getAttribute("aria-controls") ?? "")).toHaveTextContent("Compass");
	fireEvent.click(toggle);
	expect(screen.queryByText("Compass")).toBeNull();
});

test("a separator after front matter keeps the original notes out of the lead", () => {
	expect(digestLead("---\r\nkind: digest\r\n---\r\nA walk.\r\n---\r\nDetails", "2026-01-02")).toBe("A walk.");
	expect(digestLead("# Day\n\n---\nDetails", "2026-01-02")).toBeFalsy();
});

test("digest headings are plain and one quotation is shown only once", () => {
	const { container } = show('⭐ **上午 A walk**\n\n> 「Morning light」\n\n> "Morning light"');
	expect(container.querySelector(".tl-card-title")).toHaveTextContent(/^A walk$/u);
	expect(container.querySelectorAll("blockquote")).toHaveLength(1);
	expect(container.querySelector("blockquote")).toHaveTextContent("“Morning light”");
});
