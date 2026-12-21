// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AppShell } from "./app-shell.tsx";
import { ListFrame, PageFrame } from "./frames.tsx";
import type { SideStack } from "./side-layers.tsx";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function shell(width: number, side: SideStack | undefined, onBack = vi.fn(), desktop = width > 640) {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width, height: 800 } as DOMRect);
	return (
		<AppShell
			tab={{
				current: "memory",
				onSelect: vi.fn(),
				labels: { ai: "AI", memory: "Memory", tasks: "Tasks" },
				ariaLabel: "Tabs",
			}}
			meLabel="Me"
			settingsLabel="Settings"
			onOpenMe={vi.fn()}
			meOpen={false}
			side={side}
			desktop={desktop}
			onBack={onBack}
			backLabel="Back"
			list={<ListFrame title="Chats">chat list</ListFrame>}
			content={<PageFrame title="Chat">chat</PageFrame>}
			detailOpen
			composer={null}
			titlebarInset={false}
			brand={null}
			labels={{ showList: "Show list", hideList: "Hide list", resizeList: "Resize list" }}
			locationKey="/messages/main"
		/>
	);
}

function stack(titles: string[], onBack = vi.fn(), onClose = vi.fn()): SideStack {
	return {
		tabs: titles.length
			? [
					{
						key: titles[0] ?? "",
						pages: titles.map((title) => ({ key: title, title, content: <p>{title} body</p> })),
					},
				]
			: [],
		active: titles[0] ?? null,
		expanded: titles.length > 0,
		onActivate: vi.fn(),
		onMove: vi.fn(),
		onBack,
		onClose,
		onCloseAll: vi.fn(),
		onCollapse: vi.fn(),
		labels: {
			pane: "Details",
			back: "Back",
			close: "Close",
			closeTab: (title) => `Close ${title}`,
			closeAll: "Close all details",
			collapse: "Collapse details",
			expand: "Expand details",
			resize: "Resize details",
		},
	};
}

test("a single reader has one close action and keeps the chat interactive", () => {
	const side = stack(["Bot"]);
	render(shell(1280, side));
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.getByRole("tab", { name: "Bot" })).toHaveAttribute("aria-selected", "true");
	expect(document.querySelector('[data-page-layer="detail"]')).not.toHaveAttribute("inert");
	expect(screen.queryByRole("button", { name: "Close Bot" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Close all details" }));
	fireEvent.click(screen.getByRole("button", { name: "Collapse details" }));
	expect(side.onClose).not.toHaveBeenCalled();
	expect(side.onCloseAll).toHaveBeenCalledTimes(1);
	expect(side.onCollapse).toHaveBeenCalledTimes(1);
});

test("multiple details can close individually without losing the rest", () => {
	const side = stack(["Notebook"]);
	render(shell(1280, { ...side, tabs: [...side.tabs, ...stack(["Photo"]).tabs] }));
	fireEvent.click(screen.getByRole("button", { name: "Close Notebook" }));
	expect(side.onClose).toHaveBeenCalledWith("Notebook");
	expect(side.onCloseAll).not.toHaveBeenCalled();
});

test("a close-only desktop page replaces the tab strip without taking its close action away", () => {
	const side = {
		...stack(["Bot status"]),
		tabs: [
			{
				key: "Bot status",
				pages: [
					{ key: "Bot status", title: "Bot status", content: "Status body", desktopHeader: "close-only" as const },
				],
			},
		],
	};
	render(shell(1280, side));
	expect(screen.getByRole("region", { name: "Bot status" })).toHaveTextContent("Status body");
	expect(screen.queryByRole("tablist")).toBeNull();
	expect(screen.queryByRole("tabpanel")).toBeNull();
	const collapse = screen.getByRole("button", { name: "Collapse details" });
	fireEvent.click(collapse);
	expect(side.onCollapse).toHaveBeenCalledTimes(1);
	expect(side.onCloseAll).not.toHaveBeenCalled();
	const close = screen.getByRole("button", { name: "Close" });
	expect(close.closest("header")).not.toHaveClass("border-b");
	fireEvent.click(close);
	expect(side.onCloseAll).toHaveBeenCalledTimes(1);
});

test.each([390, 844])("a %ipx mobile host presents one detail with Back, independent of orientation", (width) => {
	const side = stack(["Group info", "Card"]);
	render(shell(width, side, vi.fn(), false));
	expect(screen.queryByRole("dialog", { name: "Group info" })).toBeNull();
	const card = screen.getByRole("dialog", { name: "Card" });
	expect(card).toHaveAttribute("data-page-layer", "side");
	expect(card).toHaveAttribute("data-page-side", "right");
	expect(screen.queryByRole("tab")).toBeNull();
	expect(screen.queryByRole("button", { name: "Close all details" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Collapse details" })).toBeNull();
	fireEvent.click(card.querySelector("header button") as HTMLElement);
	fireEvent.keyDown(window, { key: "Escape" });
	expect(side.onBack).toHaveBeenCalledTimes(2);
	// The chat under the panel cannot be reached while the panel is open.
	expect(document.querySelector('[data-page-layer="detail"]')).toHaveAttribute("inert");
});

test("no pages means no panel", () => {
	render(shell(1280, stack([])));
	expect(screen.queryByRole("tablist", { name: "Details" })).toBeNull();
});

test.each([390, 1360])("reading detail uses a single wrapping heading and one return action at %s", (width) => {
	const side = stack(["Meeting"]);
	const page = side.tabs[0]?.pages[0];
	if (!page) throw Error("Missing test page");
	page.fillWorkspace = true;
	const { container } = render(shell(width, side));
	expect(screen.getByRole("heading", { name: "Meeting", level: 1 })).toBeVisible();
	expect(screen.queryByRole("tab", { name: "Meeting" })).toBeNull();
	if (width > 640) expect(container.querySelector("[data-work-views-area=list]")).toHaveClass("hidden");
	const back = screen
		.getByRole("heading", { name: "Meeting" })
		.closest("[data-shell-frame]")
		?.querySelector<HTMLButtonElement>("header button");
	if (!back) throw Error("Missing back action");
	fireEvent.click(back);
	expect(side.onBack).toHaveBeenCalledTimes(1);
});

test.each(["status-goal:1", "goal:2", "schedule:3", "status-schedule:4", "status-item:5", "meeting:6"])(
	"only task headings render the supplied icon for %s",
	(key) => {
		const side = stack([key]);
		const page = side.tabs[0]?.pages[0];
		if (!page) throw Error("Missing page");
		page.fillWorkspace = true;
		page.icon = <span data-testid="topic" />;
		render(shell(1360, side));
		const heading = screen.getByRole("heading", { name: key });
		expect(Boolean(heading.querySelector("[data-testid=topic]"))).toBe(!key.startsWith("meeting:"));
	},
);
