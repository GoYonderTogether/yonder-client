// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { TABS } from "../navigation/routes.ts";
import { Rail, type RailProps } from "./rail.tsx";

test("the macOS inset reserves a draggable 52px row above the avatar", () => {
	const { container } = render(
		<Rail
			current="people"
			onSelect={vi.fn()}
			labels={{ ai: "AI", memory: "Memory", ideas: "Ideas", tasks: "Tasks", people: "People" }}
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

test("the Tasks tab is selected while People keeps its accessible unread count", () => {
	const select = vi.fn();
	render(
		<Rail
			current="tasks"
			onSelect={select}
			labels={{ ai: "AI", memory: "Memory", ideas: "Ideas", tasks: "Tasks", people: "People" }}
			ariaLabel="Tabs"
			renderAvatar={() => null}
			onOpenMe={vi.fn()}
			meOpen={false}
			meLabel="Me"
			settingsLabel="Settings"
			titlebarInset={false}
			unread={{ people: { count: 3, label: "3 unread messages" } }}
		/>,
	);
	const contacts = screen.getByRole("button", { name: "Tasks", current: "page" });
	fireEvent.click(contacts);
	expect(select).toHaveBeenCalledWith("tasks");
	expect(screen.getByRole("button", { name: "People" })).toHaveAccessibleDescription("3 unread messages");
	expect(screen.getByRole("img", { name: "3 unread messages" })).toHaveTextContent(/^3/);
});

test("People shows 99+ past 99, and a plain dot when only muted chats are unread", () => {
	const view = (messagesUnread: { count: number; dot?: boolean; label: string }) => (
		<Rail
			current="tasks"
			onSelect={vi.fn()}
			labels={{ ai: "AI", memory: "Memory", ideas: "Ideas", tasks: "Tasks", people: "People" }}
			ariaLabel="Tabs"
			renderAvatar={() => null}
			onOpenMe={vi.fn()}
			meOpen={false}
			meLabel="Me"
			settingsLabel="Settings"
			titlebarInset={false}
			unread={{ people: messagesUnread }}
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
		labels: { ai: "AI", memory: "Memory", ideas: "Ideas", tasks: "Tasks", people: "People" },
		ariaLabel: "Tabs",
		renderAvatar: () => null,
		onOpenMe: vi.fn(),
		meOpen: false,
		meLabel: "Me",
		settingsLabel: "Settings",
		titlebarInset: false,
	};
	const { rerender } = render(<Rail {...props} current="people" meOpen />);
	const outline = 'svg g[fill="none"][stroke="currentColor"]';
	const fill = 'svg g[mask][fill="currentColor"]';

	for (const name of Object.values(props.labels)) {
		const button = screen.getByRole("button", { name });
		expect(button.querySelector(outline)).toBeInTheDocument();
		expect(button.querySelector(fill)).not.toBeInTheDocument();
	}

	for (const current of TABS) {
		rerender(<Rail {...props} current={current} />);
		const button = screen.getByRole("button", { name: props.labels[current], current: "page" });
		expect(button.querySelector(outline)).not.toBeInTheDocument();
		expect(button.querySelector(fill)).toBeInTheDocument();
	}
});
