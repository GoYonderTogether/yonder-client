// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { ICON_STROKE } from "@yonder/ui-tokens";
import { expect, test, vi } from "vitest";
import { TABS } from "../navigation/routes.ts";
import { Rail, type RailProps } from "./rail.tsx";

test("the macOS inset reserves a draggable 52px row above the avatar", () => {
	const { container } = render(
		<Rail
			current="ai"
			onSelect={vi.fn()}
			labels={{ ai: "AI", memory: "Memory", ideas: "Ideas", tasks: "Tasks" }}
			ariaLabel="Tabs"
			renderAvatar={() => <span>avatar</span>}
			onOpenMe={vi.fn()}
			meOpen={false}
			meLabel="Me"
			settingsLabel="Settings"
			updateAction={<button type="button">Update ready</button>}
			titlebarInset
		/>,
	);
	expect(screen.getByRole("button", { name: "Update ready" }).nextElementSibling).toBe(
		screen.getByRole("button", { name: "Settings" }),
	);
	const rail = screen.getByRole("navigation", { name: "Tabs" });
	const header = container.querySelector("header");
	expect(header).toHaveAttribute("data-tauri-drag-region");
	expect(header).toHaveClass("h-[var(--titlebar-height)]");
	expect(header).not.toContainElement(screen.getByRole("button", { name: "Me" }));
	expect(rail.children[1]).toContainElement(screen.getByRole("button", { name: "Me" }));
});

test("the Tasks tab is selected while AI keeps its accessible unread count", () => {
	const select = vi.fn();
	render(
		<Rail
			current="tasks"
			onSelect={select}
			labels={{ ai: "AI", memory: "Memory", ideas: "Ideas", tasks: "Tasks" }}
			ariaLabel="Tabs"
			renderAvatar={() => null}
			onOpenMe={vi.fn()}
			meOpen={false}
			meLabel="Me"
			settingsLabel="Settings"
			titlebarInset={false}
			unread={{ ai: { count: 3, label: "3 unread messages" } }}
		/>,
	);
	const tasks = screen.getByRole("button", { name: "Tasks", current: "page" });
	fireEvent.click(tasks);
	expect(select).toHaveBeenCalledWith("tasks");
	expect(screen.getByRole("button", { name: "AI" })).toHaveAccessibleDescription("3 unread messages");
	expect(screen.getByRole("img", { name: "3 unread messages" })).toHaveTextContent(/^3/);
});

test("AI shows 99+ past 99, and a plain dot when only muted chats are unread", () => {
	const view = (messagesUnread: { count: number; dot?: boolean; label: string }) => (
		<Rail
			current="tasks"
			onSelect={vi.fn()}
			labels={{ ai: "AI", memory: "Memory", ideas: "Ideas", tasks: "Tasks" }}
			ariaLabel="Tabs"
			renderAvatar={() => null}
			onOpenMe={vi.fn()}
			meOpen={false}
			meLabel="Me"
			settingsLabel="Settings"
			titlebarInset={false}
			unread={{ ai: messagesUnread }}
		/>
	);
	const { rerender } = render(view({ count: 120, label: "120 unread messages" }));
	expect(screen.getByRole("img", { name: "120 unread messages" })).toHaveTextContent("99+");
	rerender(view({ count: 0, dot: true, label: "Muted unread" }));
	expect(screen.getByRole("img", { name: "Muted unread" }).firstElementChild).toHaveClass("sr-only");
	rerender(view({ count: 0, dot: false, label: "None" }));
	expect(screen.queryByRole("img")).not.toBeInTheDocument();
});

test("every tab changes from a hollow outline to the filled glyph when selected", () => {
	const props: Omit<RailProps, "current"> = {
		onSelect: vi.fn(),
		labels: { ai: "AI", memory: "Memory", ideas: "Ideas", tasks: "Tasks" },
		ariaLabel: "Tabs",
		renderAvatar: () => null,
		onOpenMe: vi.fn(),
		meOpen: false,
		meLabel: "Me",
		settingsLabel: "Settings",
		titlebarInset: false,
	};
	const { rerender } = render(<Rail {...props} current="ai" meOpen />);
	for (const name of Object.values(props.labels)) {
		const icon = screen.getByRole("button", { name }).querySelector("svg.lucide");
		expect(icon).toHaveAttribute("aria-hidden", "true");
		expect(icon).toHaveAttribute("stroke", "currentColor");
		expect(icon).toHaveAttribute("stroke-width", String(ICON_STROKE.normal));
		expect(icon).toHaveAttribute("fill", "none");
	}
	for (const current of TABS) {
		rerender(<Rail {...props} current={current} />);
		const button = screen.getByRole("button", { name: props.labels[current], current: "page" });
		const icon = button.querySelector("svg.lucide");
		expect(icon).toHaveAttribute("stroke-width", String(ICON_STROKE.selected));
		expect(icon).toHaveAttribute("fill", "currentColor");
		expect(icon).toHaveAttribute("data-selected", "true");
	}
});
