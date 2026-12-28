// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MeetingLiveDocument } from "./meeting-live-document.tsx";

test("anchors follow the discussion when an earlier section is rewritten", () => {
	const onSeek = vi.fn();
	const items = [
		{ id: "late", atMs: 4_001_000, content: "Waiting for notes" },
		{ id: "image", atMs: 3_731_000, content: "Photo" },
		{ id: "note", atMs: 15_000, content: "User note" },
	];
	const view = (first: string) => (
		<MeetingLiveDocument
			summary={{
				chapters: [{ title: "Design", body: first }],
				title: "Review",
				body: "**[1:02:11] Results**\nRecorded together.",
				throughMs: 4_000_000,
			}}
			items={items}
			onSeek={onSeek}
		/>
	);
	const { rerender } = render(view("**[00:05] Plan**\nDetails"));
	rerender(view("**[00:05] Plan**\nNew details\n\n- Item 1\n- Item 2"));
	expect(screen.getByText("User note").closest("section")).toHaveTextContent("Design");
	expect(screen.getByText("Photo").closest("section")).toHaveTextContent("Review");
	expect(screen.getByText("Waiting for notes").closest("section")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "1:02:11" }));
	expect(onSeek).toHaveBeenCalledWith(3_731_000);
});

test("unavailable and out-of-range anchors preserve text without invalid seek actions", () => {
	render(
		<MeetingLiveDocument
			summary={{
				title: "Old recording",
				body: "**[00:10] Opening**\nNo source yet.\n\n**[300:00] Later**\nToo late.",
				throughMs: 30_000,
			}}
			durationMs={9_999}
			onSeek={vi.fn()}
		/>,
	);
	expect(screen.getByText("Opening")).toBeVisible();
	expect(screen.getByText("Later")).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
});

test("only consecutive suggestions collapse, separately within topics and after the last anchor", () => {
	const ids = [
		"suggestion:a",
		"suggestion:b",
		"note",
		"suggestion:c",
		"photo",
		"suggestion:d",
		"suggestion:e",
		"suggestion:f",
		"suggestion:g",
	];
	const { container } = render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MeetingLiveDocument
				summary={{ title: "Review", body: "**[00:00] A**\nText\n\n**[00:06] B**\nMore text", throughMs: 6_000 }}
				items={ids.map((id, i) => ({ id, atMs: i * 1000, content: <p key={id}>{id}</p> }))}
			/>
		</I18nextProvider>,
	);
	expect(screen.getAllByText("查看之前的 1 条建议")).toHaveLength(2);
	expect(screen.getByText("suggestion:a")).not.toBeVisible();
	expect(screen.getByText("suggestion:f")).not.toBeVisible();
	for (const id of ids.filter((id) => !["suggestion:a", "suggestion:f"].includes(id))) {
		expect(screen.getByText(id)).toBeVisible();
	}
	for (const summary of container.querySelectorAll("summary")) fireEvent.click(summary);
	expect(
		Array.from(container.querySelectorAll("p"), (p) => p.textContent).filter((value) => ids.includes(value ?? "")),
	).toEqual(ids);
	expect(screen.getByText("suggestion:a")).toBeVisible();
	expect(screen.getByText("suggestion:f")).toBeVisible();
});
