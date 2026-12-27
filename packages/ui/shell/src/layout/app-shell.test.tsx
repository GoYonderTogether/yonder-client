// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { AppShell } from "./app-shell.tsx";
import { ListFrame, PageFrame } from "./frames.tsx";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function DraftDetail() {
	const [value, setValue] = useState("");
	return <input aria-label="Draft" value={value} onChange={(event) => setValue(event.target.value)} />;
}

test("entering me opens the left layer and Escape returns through its root", () => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 820 } as DOMRect);
	const onBack = vi.fn();
	const shell = (meOpen: boolean) => (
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
			meOpen={meOpen}
			me={
				meOpen
					? { list: <ListFrame title="Me">settings list</ListFrame>, pages: [], closeLabel: "Close", onClose: onBack }
					: undefined
			}
			onBack={onBack}
			backLabel="Back"
			list={
				<ListFrame title="Me">
					<span>settings list</span>
				</ListFrame>
			}
			content={<PageFrame>{null}</PageFrame>}
			detailOpen={meOpen}
			composer={null}
			titlebarInset={false}
			brand={null}
			labels={{ showList: "Show list", hideList: "Hide list", resizeList: "Resize list" }}
			locationKey={meOpen ? "/me" : "/messages"}
		/>
	);

	const { rerender } = render(shell(false));
	expect(screen.queryByRole("region", { name: "Me" })).not.toBeInTheDocument();
	rerender(shell(true));
	expect(screen.getByRole("region", { name: "Me" })).toHaveAttribute("data-page-side", "left");
	fireEvent.keyDown(window, { key: "Escape" });
	expect(onBack).toHaveBeenCalledTimes(1);
});

test("the detail instance and its focus survive a mobile-to-desktop resize", () => {
	const observers = new Set<ResizeObserverCallback>();
	const resize = (width: number) =>
		observers.forEach((callback) => {
			callback([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver);
		});
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(private callback: ResizeObserverCallback) {
				observers.add(callback);
			}
			observe() {}
			disconnect() {
				observers.delete(this.callback);
			}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 390 } as DOMRect);
	render(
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
			onBack={vi.fn()}
			backLabel="Back"
			list={<ListFrame title="Me">settings list</ListFrame>}
			content={
				<PageFrame>
					<DraftDetail />
				</PageFrame>
			}
			detailOpen
			composer={null}
			titlebarInset={false}
			brand={null}
			labels={{ showList: "Show list", hideList: "Hide list", resizeList: "Resize list" }}
			locationKey="/me/models/add"
		/>,
	);
	const input = screen.getByRole("textbox", { name: "Draft" });
	fireEvent.change(input, { target: { value: "draft" } });
	input.focus();
	for (const width of [820, 1280, 820, 390]) {
		act(() => resize(width));
		expect(screen.getByRole("textbox", { name: "Draft" })).toBe(input);
		expect(input).toHaveValue("draft");
		expect(input).toHaveFocus();
	}
});

test("desktop clipping, folding past 55%, and restoring preserve the live draft", () => {
	vi.stubGlobal("PointerEvent", MouseEvent);
	vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
	Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
	Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", { configurable: true, value: vi.fn() });
	Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { configurable: true, value: () => true });
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1280 } as DOMRect);
	const onBack = vi.fn();
	const shell = (workspaceContentAvailable: boolean, detailOpen = true) => (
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
			onBack={onBack}
			backLabel="Back"
			desktop
			list={<ListFrame title="People">list</ListFrame>}
			content={
				<PageFrame>
					<DraftDetail />
				</PageFrame>
			}
			detailOpen={detailOpen}
			workspaceContentAvailable={workspaceContentAvailable}
			composer={null}
			titlebarInset={false}
			brand={null}
			labels={{ showList: "Show list", hideList: "Hide list", resizeList: "Resize list" }}
			locationKey="/messages"
		/>
	);
	const { container, rerender } = render(shell(true));
	const input = screen.getByRole("textbox", { name: "Draft" });
	const list = container.querySelector('[data-work-views-area="list"]');
	const splitter = screen.getByRole("separator");
	fireEvent.change(input, { target: { value: "draft" } });
	fireEvent.pointerDown(splitter, { button: 0, clientX: 400 });
	expect(container.querySelector("[data-pane-drag-shield]")).not.toBeNull();
	fireEvent.pointerMove(splitter, { clientX: 257 });
	expect(list).not.toHaveAttribute("inert");
	expect(splitter).toHaveAttribute("aria-valuenow", "260");
	fireEvent.pointerMove(splitter, { clientX: 256 });
	expect(list).toHaveAttribute("inert");
	expect(list).toHaveStyle({ width: "0px" });
	expect(container.querySelector("[data-pane-drag-shield]")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Show list" }));
	expect(list).not.toHaveAttribute("inert");
	expect(onBack).not.toHaveBeenCalled();
	expect(screen.getByRole("textbox", { name: "Draft" })).toBe(input);
	expect(input).toHaveValue("draft");
	fireEvent.keyDown(screen.getByRole("separator"), { key: "End" });
	expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "560");
	fireEvent.click(screen.getByRole("button", { name: "Hide list" }));
	expect(list).toHaveAttribute("inert");
	expect(list).toHaveStyle({ width: "0px" });
	fireEvent.click(screen.getByRole("button", { name: "Show list" }));
	expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "560");

	// An empty conversation frame is still a React node; it must not qualify as workspace content.
	fireEvent.click(screen.getByRole("button", { name: "Hide list" }));
	rerender(shell(false, false));
	expect(list).not.toHaveAttribute("inert");
	expect(screen.queryByRole("button", { name: "Hide list" })).not.toBeInTheDocument();
	const emptySplitter = screen.getByRole("separator");
	fireEvent.keyDown(emptySplitter, { key: "Home" });
	fireEvent.pointerDown(emptySplitter, { button: 0, clientX: 400 });
	fireEvent.pointerMove(emptySplitter, { clientX: 100 });
	fireEvent.pointerUp(emptySplitter, { clientX: 100 });
	expect(list).not.toHaveAttribute("inert");
	expect(emptySplitter).toHaveAttribute("aria-valuenow", "260");
	rerender(shell(true));
	expect(list).not.toHaveAttribute("inert");
	expect(screen.getByRole("button", { name: "Hide list" })).toBeInTheDocument();
});

test("the floating status container is the one measured into --floating-status-height", () => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1280, height: 0 } as DOMRect);
	const props = {
		tab: {
			current: "memory" as const,
			onSelect: vi.fn(),
			labels: { ai: "AI", memory: "Memory", tasks: "Tasks" },
			ariaLabel: "Tabs",
		},
		meLabel: "Me",
		settingsLabel: "Settings",
		onOpenMe: vi.fn(),
		meOpen: false,
		onBack: vi.fn(),
		backLabel: "Back",
		detailOpen: true,
		composer: null,
		titlebarInset: false,
		brand: null,
		labels: { showList: "Show list", hideList: "Hide list", resizeList: "Resize list" },
		locationKey: "/messages",
		list: <span>list</span>,
		content: <span data-testid="page-content">content</span>,
	};
	const { rerender } = render(<AppShell {...props} status={<span>Recording</span>} />);
	const modeRoot = document.querySelector<HTMLElement>("[data-layout-mode]");
	const floating = document.querySelector<HTMLElement>("[data-floating-status]");
	expect(floating).not.toBeNull();
	// `useChromeSize` writes the variable to the measured element's parent. That parent must be an
	// ancestor of the page content the message list lives in, so `messages-page` inherits the height
	// and its jump-to-latest button and scroll padding can read `--floating-status-height`.
	const floatingParent = floating?.parentElement;
	expect(modeRoot?.contains(floatingParent ?? null)).toBe(true);
	expect(floatingParent?.contains(screen.getByTestId("page-content"))).toBe(true);
	expect(screen.getByText("Recording")).toBeInTheDocument();
	rerender(<AppShell {...props} status={null} />);
	expect(document.querySelector("[data-floating-status]")).toBeNull();
});

test("a departing Me child stops consuming Escape before its animation finishes", () => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 390 } as DOMRect);
	const close = vi.fn();
	const props = {
		tab: {
			current: "memory" as const,
			onSelect: vi.fn(),
			labels: { ai: "AI", memory: "Memory", tasks: "Tasks" },
			ariaLabel: "Tabs",
		},
		meLabel: "Me",
		settingsLabel: "Settings",
		onOpenMe: vi.fn(),
		meOpen: true,
		backLabel: "Back",
		list: <span>chats</span>,
		content: null,
		detailOpen: false,
		composer: null,
		titlebarInset: false,
		brand: null,
		labels: { showList: "Show list", hideList: "Hide list", resizeList: "Resize list" },
		locationKey: "/messages",
	};
	const onBack = vi.fn();
	const { rerender } = render(
		<AppShell
			{...props}
			onBack={onBack}
			me={{
				list: <span>settings list</span>,
				pages: [{ key: "/me/about", content: <span>about body</span> }],
				onClose: close,
				closeLabel: "Close",
			}}
		/>,
	);
	fireEvent.keyDown(window, { key: "Escape" });
	expect(onBack).toHaveBeenCalledTimes(1);
	rerender(
		<AppShell
			{...props}
			onBack={onBack}
			me={{ list: <span>settings list</span>, pages: [], closeLabel: "Close", onClose: close }}
		/>,
	);
	fireEvent.keyDown(window, { key: "Escape" });
	expect(close).toHaveBeenCalledTimes(1);
});

test.each([
	{ name: "an ordinary right detail already open before the resize", initial: true, root: {} },
	{ name: "a right detail opened with the resize", initial: false, root: {} },
	{ name: "a live recording already open before the resize", initial: true, root: { preferredWidth: 400 } },
])("$name stays open", ({ initial, root }) => {
	const resize = new Map<Element, ResizeObserverCallback>();
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(private readonly callback: ResizeObserverCallback) {}
			observe(element: Element) {
				resize.set(element, this.callback);
			}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1280 } as DOMRect);
	const onCollapse = vi.fn();
	const shell = (expanded: boolean, narrow = false) => (
		<AppShell
			desktop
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
			onBack={vi.fn()}
			backLabel="Back"
			list={<ListFrame title="Chats">Chats</ListFrame>}
			content={<PageFrame>Conversation</PageFrame>}
			detailOpen
			composer={null}
			titlebarInset={false}
			brand={null}
			labels={{ showList: "Show list", hideList: "Hide list", resizeList: "Resize list" }}
			locationKey="/messages/sample"
			side={{
				active: expanded ? "preview" : null,
				expanded,
				tabs: expanded
					? [
							{
								key: "preview",
								pages: [
									{
										key: "preview",
										title: "Preview",
										...root,
										cover: narrow && "preferredWidth" in root,
										content: <DraftDetail />,
									},
								],
							},
						]
					: [],
				onActivate: vi.fn(),
				onMove: vi.fn(),
				onBack: vi.fn(),
				onClose: vi.fn(),
				onCloseAll: vi.fn(),
				onCollapse,
				labels: {
					pane: "Details",
					back: "Back",
					close: "Close",
					closeTab: (title) => title,
					closeAll: "Close all",
					collapse: "Collapse",
					expand: "Expand",
					resize: "Resize",
				},
			}}
		/>
	);
	const { rerender } = render(shell(initial));
	const pane = screen.queryByRole("textbox", { name: "Draft" });
	if (initial) {
		if (!pane) throw Error("Missing open detail");
		fireEvent.change(pane, { target: { value: "keep this note" } });
		fireEvent.click(screen.getByRole("button", { name: "Hide list" }));
		expect(screen.getByRole("textbox", { name: "Draft" })).toBe(pane);
		fireEvent.click(screen.getByRole("button", { name: "Show list" }));
		expect(screen.getByRole("textbox", { name: "Draft" })).toBe(pane);
		expect(onCollapse).not.toHaveBeenCalled();
	}
	const owner = document.querySelector("[data-layout-mode]");
	if (!owner) throw new Error("Shell layout root not found");
	expect(owner).toHaveAttribute("data-layout-mode", "wide");
	const panes = owner.querySelector("[data-detail-dock]")?.parentElement;
	if (!panes) throw Error("Shared pane area not found");
	const notify = resize.get(owner);
	const resizePanes = resize.get(panes);
	if (!notify || !resizePanes) throw Error("Expected both viewport and pane measurements");
	act(() => {
		notify([{ contentRect: { width: 680 } } as ResizeObserverEntry], {} as ResizeObserver);
		resizePanes([{ contentRect: { width: 596 } } as ResizeObserverEntry], {} as ResizeObserver);
		rerender(shell(true, true));
	});
	expect(owner).toHaveAttribute("data-layout-mode", "medium");
	expect(onCollapse).not.toHaveBeenCalled();
	const current = screen.getByRole("textbox", { name: "Draft" });
	expect(current).toBeVisible();
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.queryByRole("separator", { name: "Resize" })).toBeNull();
	if (initial) {
		expect(current).toBe(pane);
		expect(current).toHaveValue("keep this note");
	}
	fireEvent.change(current, { target: { value: "edited while narrow" } });
	act(() => {
		notify([{ contentRect: { width: 1280 } } as ResizeObserverEntry], {} as ResizeObserver);
		resizePanes([{ contentRect: { width: 1196 } } as ResizeObserverEntry], {} as ResizeObserver);
		rerender(shell(true));
	});
	expect(screen.getByRole("separator", { name: "Resize" })).toBeVisible();
	expect(screen.getByRole("textbox", { name: "Draft" })).toBe(current);
	expect(current).toHaveValue("edited while narrow");
	expect(onCollapse).not.toHaveBeenCalled();
});

test("on mobile main Bot, showContentBack replaces the settings button with Back", () => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 390 } as DOMRect);
	const onBack = vi.fn();
	const onOpenMe = vi.fn();
	render(
		<AppShell
			desktop={false}
			tab={{
				current: "ai",
				onSelect: vi.fn(),
				labels: { ai: "AI", memory: "Memory", tasks: "Tasks" },
				ariaLabel: "Tabs",
				mobileBot: { label: "AI", active: true, icon: null, onSelect: vi.fn() },
			}}
			meLabel="Me"
			settingsLabel="Settings"
			onOpenMe={onOpenMe}
			meOpen={false}
			onBack={onBack}
			backLabel="Back"
			showContentBack
			list={null}
			content={<PageFrame>Conversation</PageFrame>}
			detailOpen={false}
			composer={null}
			titlebarInset={false}
			brand={null}
			labels={{ showList: "Show list", hideList: "Hide list", resizeList: "Resize list" }}
			locationKey="/ai"
		/>,
	);
	expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
	const backButton = screen.getByRole("button", { name: "Back" });
	fireEvent.click(backButton);
	expect(onBack).toHaveBeenCalledTimes(1);
});

test.each([
	{ width: 390, desktop: false },
	{ width: 660, desktop: true },
	{ width: 1400, desktop: true },
])("direct quota uses the existing settings layout at $width px", ({ width, desktop }) => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width } as DOMRect);
	const close = vi.fn();
	const props = {
		desktop,
		tab: {
			current: "memory" as const,
			onSelect: vi.fn(),
			labels: { ai: "AI", memory: "Memory", tasks: "Tasks" },
			ariaLabel: "Tabs",
		},
		meLabel: "Me",
		settingsLabel: "Settings",
		onOpenMe: vi.fn(),
		meOpen: true,
		backLabel: "Back",
		list: <span>chats</span>,
		content: <DraftDetail />,
		detailOpen: true,
		composer: null,
		titlebarInset: false,
		brand: null,
		labels: { showList: "Show list", hideList: "Hide list", resizeList: "Resize list" },
		locationKey: "/messages",
	};
	const onBack = vi.fn();

	const { rerender } = render(<AppShell {...props} meOpen={false} onBack={onBack} />);
	const draft = screen.getByRole("textbox", { name: "Draft" });
	fireEvent.change(draft, { target: { value: "unfinished" } });
	rerender(
		<AppShell
			{...props}
			onBack={onBack}
			me={{
				standaloneLabel: "Quota",
				list: <span>settings list</span>,
				pages: [{ key: "/me/quota", content: <PageFrame title="Quota">quota body</PageFrame> }],
				onClose: close,
				closeLabel: "Close",
			}}
		/>,
	);
	expect(screen.getByText("quota body")).toBeVisible();
	if (width === 1400) {
		expect(screen.getByText("settings list")).toBeVisible();
		expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Close" }));
		expect(close).toHaveBeenCalledOnce();
	} else {
		expect(screen.queryByText("settings list")).toBeNull();
		expect(screen.getByRole("dialog", { name: "Quota" })).toHaveAttribute("data-page-side", "right");
		fireEvent.keyDown(window, { key: "Escape" });
		expect(onBack).toHaveBeenCalledOnce();
	}
	rerender(<AppShell {...props} meOpen={false} onBack={onBack} />);
	expect(screen.getByRole("textbox", { name: "Draft" })).toBe(draft);
	expect(draft).toHaveValue("unfinished");
});
