// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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
