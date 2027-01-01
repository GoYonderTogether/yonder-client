// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { ListFrame } from "./frames.tsx";
import { ShellProvider } from "./shell-context.tsx";

test("a first-level switcher stays below the title and above the scrolling list on every layout", () => {
	const list = (mode: "mobile" | "compact" | "medium" | "wide") => (
		<ShellProvider value={{ mode, left: <button type="button">Me</button>, meOpen: false }}>
			<ListFrame
				title="Tasks"
				action={<button type="button">Add</button>}
				afterTopBar={<button type="button">Scheduled</button>}
			>
				List content
			</ListFrame>
		</ShellProvider>
	);
	const { container, rerender } = render(list("mobile"));
	for (const mode of ["mobile", "compact", "medium", "wide"] as const) {
		rerender(list(mode));
		const header = container.querySelector("header");
		const switcher = screen.getByRole("button", { name: "Scheduled" });
		expect(header).not.toContainElement(switcher);
		expect(header?.nextElementSibling).toContainElement(switcher);
		expect(header).toContainElement(screen.getByRole("button", { name: "Me" }));
		expect(header).toContainElement(screen.getByRole("button", { name: "Add" }));
		expect(header).toContainElement(screen.getByRole("heading", { name: "Tasks" }));
		expect(container.querySelector("[data-frame-scroll]")).not.toContainElement(
			screen.getByRole("button", { name: "Scheduled" }),
		);
	}
});

test("restores each tab's list position after a tab switch or pushed page", () => {
	const positions = { current: {} as Record<string, number> };
	const list = (key: string) => (
		<ShellProvider value={{ mode: "mobile", left: null, meOpen: false, scroll: { key, positions } }}>
			<ListFrame key={key}>
				<span>{key}</span>
			</ListFrame>
		</ShellProvider>
	);
	const { rerender } = render(list("messages"));
	const messages = screen.getByText("messages").parentElement as HTMLDivElement;
	messages.scrollTop = 145;
	fireEvent.scroll(messages);

	rerender(list("tasks"));
	const tasks = screen.getByText("tasks").parentElement as HTMLDivElement;
	expect(tasks.scrollTop).toBe(0);
	tasks.scrollTop = 70;
	fireEvent.scroll(tasks);

	rerender(list("messages"));
	expect(screen.getByText("messages").parentElement?.scrollTop).toBe(145);
	rerender(list("tasks"));
	expect(screen.getByText("tasks").parentElement?.scrollTop).toBe(70);
});

test("switching segments on a mounted list restores positions within each tab", () => {
	const positions = { current: {} as Record<string, number> };
	const list = (key: string, section: string) => (
		<ShellProvider value={{ mode: "mobile", left: null, meOpen: false, scroll: { key, positions } }}>
			<ListFrame scrollKey={section}>{section}</ListFrame>
		</ShellProvider>
	);
	const { container, rerender } = render(list("tasks", "ongoing"));
	const scroller = container.querySelector("[data-frame-scroll]") as HTMLElement;
	fireEvent.scroll(scroller, { target: { scrollTop: 145 } });
	rerender(list("tasks", "ended"));
	expect(scroller.scrollTop).toBe(0);
	fireEvent.scroll(scroller, { target: { scrollTop: 70 } });
	rerender(list("other", "ongoing"));
	expect(scroller.scrollTop).toBe(0);
	rerender(list("tasks", "ongoing"));
	expect(scroller.scrollTop).toBe(145);
	rerender(list("tasks", "ended"));
	expect(scroller.scrollTop).toBe(70);
});
