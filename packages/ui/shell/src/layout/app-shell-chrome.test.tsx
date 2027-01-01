// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { setShellHaptics } from "../navigation/feedback.ts";
import type { AppShellProps } from "./app-shell.tsx";
import { AppShell } from "./app-shell.tsx";
import { ListFrame, PageFrame } from "./frames.tsx";
import { fitPanes } from "./use-pane-layout.ts";

afterEach(() => {
	setShellHaptics(null);
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const props: AppShellProps = {
	tab: {
		current: "memory",
		onSelect() {},
		labels: { ai: "AI", memory: "Memory", tasks: "Tasks" },
		ariaLabel: "Tabs",
	},
	meLabel: "Me",
	settingsLabel: "Settings",
	onOpenMe() {},
	meOpen: false,
	onBack() {},
	backLabel: "Back",
	list: <ListFrame title="Messages">Conversation list</ListFrame>,
	content: <PageFrame title="Conversation">Conversation content</PageFrame>,
	detailOpen: false,
	composer: <textarea aria-label="Message" />,
	titlebarInset: false,
	brand: null,
	labels: { showList: "Show list", hideList: "Hide list", resizeList: "Resize list" },
	locationKey: "/messages",
};

const attachmentSide: NonNullable<AppShellProps["side"]> = {
	tabs: [{ key: "attachment", pages: [{ key: "attachment", title: "Attachment", content: "Preview" }] }],
	active: "attachment",
	expanded: true,
	onActivate() {},
	onMove() {},
	onBack() {},
	onClose() {},
	onCloseAll() {},
	onCollapse() {},
	labels: {
		pane: "Details",
		back: "Back",
		close: "Close",
		closeTab: (title) => `Close ${title}`,
		closeAll: "Close all",
		collapse: "Collapse",
		expand: "Expand",
		resize: "Resize",
	},
};

function viewport(width: number) {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width } as DOMRect);
}

test("the mobile lens replaces each outline with a solid silhouette at the same size", () => {
	viewport(390);
	render(<AppShell {...props} />);
	const tabs = screen.getByRole("navigation", { name: "Tabs" });
	const base = tabs.querySelectorAll("[data-liquid-track] svg");
	const lens = tabs.querySelectorAll("[data-liquid-lens] svg");
	expect(base).toHaveLength(Object.keys(props.tab.labels).length);
	expect(lens).toHaveLength(base.length);
	base.forEach((outline, i) => {
		const solid = lens.item(i);
		expect(outline).toHaveAttribute("fill", "none");
		expect(outline).toHaveAttribute("stroke", "currentColor");
		expect(solid).toHaveAttribute("fill", "currentColor");
		expect(solid).toHaveAttribute("stroke", "none");
		expect(solid).not.toHaveAttribute("fill-opacity");
		expect(solid.getAttribute("viewBox")).toBe(outline.getAttribute("viewBox"));
		expect(solid.querySelector("path")?.getAttribute("d")).not.toBe(outline.querySelector("path")?.getAttribute("d"));
	});
});

test("the real list/detail frames share one active mobile dock and one safe-area owner", () => {
	viewport(390);
	const { container, rerender } = render(<AppShell {...props} />);
	expect(container.querySelectorAll("[data-mobile-dock]")).toHaveLength(1);
	expect(screen.getByRole("navigation", { name: "Tabs" })).toBeInTheDocument();
	rerender(<AppShell {...props} detailOpen locationKey="/messages/conversation" />);
	const docks = container.querySelectorAll("[data-mobile-dock]");
	expect(docks).toHaveLength(1);
	expect(docks[0]).toContainElement(screen.getByRole("textbox", { name: "Message" }));
	expect(screen.queryByRole("navigation", { name: "Tabs" })).not.toBeInTheDocument();
	expect(docks[0]).not.toHaveClass("border-t");
	expect((docks[0] as HTMLElement).style.paddingBottom).toBe(
		"var(--dock-bottom-inset, var(--safe-area-bottom, env(safe-area-inset-bottom)))",
	);
	rerender(
		<AppShell
			{...props}
			detailOpen
			meOpen
			me={{ list: <ListFrame title="Settings">Settings</ListFrame>, pages: [], closeLabel: "Close", onClose() {} }}
		/>,
	);
	expect(container.querySelectorAll("[data-mobile-dock]")).toHaveLength(0);
});

test("a floating workspace action reserves its height until a regular composer replaces it", () => {
	viewport(820);
	vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({ width: 820, height: 68 } as DOMRect);
	const { container, rerender } = render(
		<AppShell {...props} desktop actionOnly composer={<button type="button">New</button>} />,
	);
	const slot = container.querySelector("[data-native-composer]") as HTMLElement;
	const frame = slot.parentElement as HTMLElement;
	expect(slot).toHaveAttribute("data-floating-action");
	expect(frame.style.getPropertyValue("--native-dock-height")).toBe("68px");
	rerender(<AppShell {...props} desktop />);
	expect(frame.style.getPropertyValue("--native-dock-height")).toBe("");
	expect(container.querySelector("[data-native-composer]")).not.toHaveAttribute("data-floating-action");
});

test("the desktop content card has the same token inset on all four sides", () => {
	viewport(1280);
	const { container } = render(<AppShell {...props} detailOpen desktop />);
	const detail = container.querySelector("[data-page-layer=detail]");
	expect(detail).toHaveClass("p-[var(--spacing-2)]");
	expect(detail).not.toHaveClass("pb-[var(--spacing-2)]", "pe-[var(--spacing-2)]");
	expect(container.querySelectorAll("[data-mobile-dock]")).toHaveLength(0);
});

test.each([
	[1280, true, "wide", 0, true],
	[1280, false, "wide", 0, false],
	[820, true, "medium", 1, true],
	[390, true, "compact", 1, true],
	[390, false, "mobile", 1, true],
] as const)(
	// The root of 「我」 closes with a round button; Back belongs to the pages pushed on it.
	"settings Back controls reflect actual parent pages at %spx desktop=%s",
	(width, desktop, mode, rootBacks, hasClose) => {
		viewport(width);
		const close = vi.fn();
		const back = vi.fn();
		const list = <ListFrame title="Settings">Settings list</ListFrame>;
		const root = { key: "/me/models", content: <PageFrame title="Models">Models list</PageFrame> };
		const nested = { key: "/me/models/add", content: <PageFrame title="Add provider">Provider editor</PageFrame> };
		const shell = (pages: (typeof root)[]) => (
			<AppShell
				{...props}
				desktop={desktop}
				meOpen
				onBack={back}
				me={{ list, pages, onClose: close, closeLabel: "Close" }}
			/>
		);
		const { container, rerender } = render(shell([]));
		expect(container.querySelector("[data-layout-mode]")).toHaveAttribute("data-layout-mode", mode);
		expect(screen.queryAllByRole("button", { name: "Back" })).toHaveLength(0);
		if (hasClose) {
			fireEvent.click(screen.getByRole("button", { name: "Close" }));
			expect(close).toHaveBeenCalledTimes(1);
		}
		rerender(shell([root]));
		expect(screen.queryAllByRole("button", { name: "Back" })).toHaveLength(rootBacks);
		rerender(shell([root, nested]));
		const parent = container.querySelector('[data-page-layer="/me/models"]');
		const child = container.querySelector('[data-page-layer="/me/models/add"]');
		expect(parent).toHaveAttribute("inert");
		expect(child).not.toHaveAttribute("inert");
		expect(child?.classList.contains("slide-page")).toBe(mode === "mobile");
		expect(container.querySelector('[data-page-layer="me"]')?.classList.contains("slide-page")).toBe(mode === "mobile");
		const controls = screen.getAllByRole("button", { name: "Back" });
		expect(controls).toHaveLength(1);
		fireEvent.click(screen.getByRole("button", { name: "Back" }));
		expect(back).toHaveBeenCalledTimes(1);
	},
);

test.each([1280, 820, 390])("desktop settings suspend the main rail at %spx", (width) => {
	viewport(width);
	const open = vi.fn();
	const close = vi.fn();
	const { container, rerender } = render(<AppShell {...props} desktop onOpenMe={open} />);
	const rail = screen.getByRole("navigation", { name: "Tabs" });
	expect(screen.queryByRole("button", { name: "Me" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Settings" }));
	expect(open).toHaveBeenCalledTimes(1);
	rerender(
		<AppShell
			{...props}
			desktop
			onOpenMe={open}
			meOpen
			me={{
				list: <ListFrame title="Settings">Settings list</ListFrame>,
				pages: [],
				closeLabel: "Close",
				onClose: close,
			}}
		/>,
	);
	expect(rail.parentElement).toHaveAttribute("inert");
	expect(screen.queryByRole("navigation", { name: "Tabs" })).not.toBeInTheDocument();
	const settings = screen.getByRole("dialog", { name: "Me" });
	expect(settings).toHaveAttribute("aria-modal", "true");
	expect(settings).not.toHaveClass("motion-safe:animate-pop-in");
	fireEvent.click(settings);
	expect(close).not.toHaveBeenCalled();
	const backdrop = container.querySelector("[data-overlay-backdrop]");
	if (width === 1280) {
		expect(rail.parentElement).not.toHaveClass("invisible");
		if (!backdrop) throw new Error("Expected a settings backdrop");
		fireEvent.click(backdrop);
	} else {
		expect(rail.parentElement).toHaveClass("invisible");
		expect(backdrop).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Close" }));
	}
	expect(close).toHaveBeenCalledTimes(1);
	rerender(<AppShell {...props} desktop onOpenMe={open} />);
	expect(screen.getByRole("navigation", { name: "Tabs" })).toBeVisible();
	expect(open).toHaveBeenCalledTimes(1);
});

test("phone layout omits the desktop settings shortcut", () => {
	viewport(390);
	render(<AppShell {...props} />);
	expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
});

const mainBot = (onSelect = () => {}) => ({
	...props,
	tab: { ...props.tab, mobileBot: { label: "Yonder", active: true, icon: null, onSelect } },
	list: null,
	detailOpen: true,
	locationKey: "/messages/main",
});

test("the main Bot is a tab root: settings on the left, the tab bar below, no back", () => {
	viewport(390);
	const open = vi.fn();
	render(<AppShell {...mainBot()} onOpenMe={open} />);
	expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
	expect(screen.queryByRole("button", { name: "Me" })).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Settings" }));
	expect(open).toHaveBeenCalledTimes(1);
	expect(screen.getByRole("button", { name: "Yonder" })).toHaveAttribute("aria-current", "page");
});

test("a floating settings hint is part of the same accessible, focus-restoring trigger", () => {
	viewport(390);
	const open = vi.fn();
	const balance = "2,180 pts available";
	const page = (hint?: string, meOpen = false, back = false) => (
		<AppShell
			{...mainBot()}
			content={
				<PageFrame floatingHeader settingsHint={hint}>
					Chat
				</PageFrame>
			}
			onOpenMe={open}
			meOpen={meOpen}
			showContentBack={back}
		/>
	);
	const { rerender } = render(page());
	const gear = screen.getByRole("button", { name: "Settings" });
	gear.focus();
	rerender(page(balance));
	expect(screen.getByRole("button", { name: "Settings", description: balance })).toBe(gear);
	expect(gear).toHaveFocus();
	fireEvent.click(screen.getByText(balance));
	expect(open).toHaveBeenCalledTimes(1);
	rerender(page(undefined, true));
	gear.blur();
	rerender(page());
	expect(gear).toHaveFocus();
	expect(gear).not.toHaveAttribute("aria-describedby");
	rerender(page(balance, false, true));
	expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
	expect(screen.queryByText(balance)).not.toBeInTheDocument();
});

test("the same dock owns root navigation and restores it after attachments close", () => {
	viewport(390);
	const { rerender } = render(<AppShell {...props} />);
	const tabs = screen.getByRole("navigation", { name: "Tabs" });
	const dock = tabs.closest("[data-mobile-dock]");
	expect(tabs.closest("[data-page-layer]")).toBeNull();

	rerender(<AppShell {...mainBot()} />);
	expect(screen.getByRole("navigation", { name: "Tabs" })).toBe(tabs);
	const composer = screen.getByRole("textbox", { name: "Message" });
	expect(dock).toContainElement(composer);

	rerender(<AppShell {...mainBot()} hideMobileTabs />);
	expect(screen.queryByRole("navigation", { name: "Tabs" })).not.toBeInTheDocument();
	expect(screen.getByRole("textbox", { name: "Message" })).toBe(composer);

	rerender(<AppShell {...mainBot()} />);
	expect(dock).toContainElement(screen.getByRole("navigation", { name: "Tabs" }));

	rerender(<AppShell {...mainBot()} side={attachmentSide} />);
	expect(dock?.querySelector("nav")).toBeNull();
	expect(dock).toContainElement(composer);
	expect(dock).toHaveAttribute("inert");

	rerender(<AppShell {...mainBot()} />);
	expect(dock).toContainElement(screen.getByRole("navigation", { name: "Tabs" }));
});

test("switching tabs plays one selection haptic; tapping the open tab plays none", () => {
	viewport(390);
	const played = vi.fn();
	setShellHaptics(played);
	const select = vi.fn();
	render(<AppShell {...mainBot()} tab={{ ...mainBot().tab, onSelect: select }} />);
	fireEvent.click(screen.getByRole("button", { name: "Yonder" }));
	expect(played).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
	expect(played).toHaveBeenCalledExactlyOnceWith("selection");
	expect(select).toHaveBeenCalledWith("tasks");
});

test("the tab bar steps aside while the keyboard is up and the composer stays", () => {
	viewport(390);
	const visual = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0 });
	vi.stubGlobal("visualViewport", visual);
	document.documentElement.dataset.nativeMobile = "true";
	try {
		render(<AppShell {...mainBot()} />);
		expect(screen.getByRole("navigation", { name: "Tabs" })).toBeInTheDocument();
		act(() => {
			window.dispatchEvent(new CustomEvent("yonder-keyboard", { detail: { height: 320, duration: 250 } }));
		});
		expect(screen.queryByRole("navigation", { name: "Tabs" })).not.toBeInTheDocument();
		expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
		act(() => {
			window.dispatchEvent(new CustomEvent("yonder-keyboard", { detail: { height: 0, duration: 250 } }));
		});
		expect(screen.getByRole("navigation", { name: "Tabs" })).toBeInTheDocument();
	} finally {
		delete document.documentElement.dataset.nativeMobile;
	}
});

test("the phone's 「我」 root closes with a round button at the trailing edge and has no back arrow", () => {
	viewport(390);
	const close = vi.fn();
	render(
		<AppShell
			{...props}
			meOpen
			me={{
				list: <ListFrame title="Settings">Settings list</ListFrame>,
				pages: [],
				closeLabel: "Close",
				onClose: close,
			}}
		/>,
	);
	const button = screen.getByRole("button", { name: "Close" });
	expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
	expect(button).toHaveClass("rounded-[var(--radius-full)]");
	const topbar = button.closest("[data-shell-topbar]");
	const slots = topbar?.querySelectorAll(":scope > div > div");
	expect(slots?.[slots.length - 1]).toContainElement(button);
	fireEvent.click(button);
	expect(close).toHaveBeenCalledTimes(1);
});

test.each([
	[840, undefined, false, 300],
	[943, undefined, false, 300],
	[944, undefined, true, 300],
	[1024, undefined, true, 320],
	[1080, undefined, true, 332],
	[1440, undefined, true, 452],
	[2048, undefined, true, 520],
	[1440, 400, true, 400],
	[1440, 630, true, 630],
	[1080, 630, true, 436],
] as const)("reader budget at %i with preference %s", (width, preferredSideWidth, inline, expectedWidth) => {
	const available = width - 84;
	const result = fitPanes({
		desktop: true,
		wide: width >= 1024,
		hasList: false,
		sideOpen: true,
		cover: false,
		fill: false,
		preferredSideWidth,
		pane: { available, width: 260, collapsed: false },
	});
	expect(result.splitSide).toBe(inline);
	expect(result.sideWidth).toBe(expectedWidth);
	expect(available - (inline ? result.sideWidth : 0)).toBeGreaterThanOrEqual(560);
});

test("desktop wide settings keep the sidebar toggle on the left and the window close on the top-right", () => {
	viewport(1280);
	const close = vi.fn();
	const { container } = render(
		<AppShell
			{...props}
			desktop
			meOpen
			me={{
				list: <ListFrame title="Settings">Settings list</ListFrame>,
				pages: [{ key: "/me/models", content: <PageFrame title="Models">Models body</PageFrame> }],
				onClose: close,
				closeLabel: "Close",
			}}
		/>,
	);
	const sidebar = container.querySelector("[data-settings-sidebar]");
	const contentCard = container.querySelector("[data-me-content-card]");
	if (!sidebar || !contentCard) throw new Error("Expected desktop settings panes");
	const hideButton = screen.getByRole("button", { name: "Hide list" });
	const closeButton = screen.getByRole("button", { name: "Close" });
	expect(sidebar).toContainElement(hideButton);
	expect(sidebar).not.toContainElement(closeButton);
	const contentSlots = contentCard.querySelectorAll("[data-shell-topbar] > div > div");
	expect(contentSlots[contentSlots.length - 1]).toContainElement(closeButton);

	fireEvent.click(hideButton);
	expect(sidebar).toHaveAttribute("hidden");
	const showButton = screen.getByRole("button", { name: "Show list" });
	expect(contentSlots[0]).toContainElement(showButton);
	expect(contentSlots[contentSlots.length - 1]).toContainElement(closeButton);
	fireEvent.click(showButton);
	expect(sidebar).not.toHaveAttribute("hidden");
	fireEvent.click(closeButton);
	expect(close).toHaveBeenCalledTimes(1);
});

test.each([320, 600, 840, 1360])("only an authorized reader gets the single composer at %i px", (width) => {
	viewport(width);
	const reader = (useComposer: boolean) => (
		<AppShell
			{...props}
			desktop={width !== 320}
			side={{
				...attachmentSide,
				tabs: [
					{
						key: "attachment",
						pages: [{ key: "timeline:1", title: "Event", content: "Body", fillWorkspace: true, useComposer }],
					},
				],
			}}
		/>
	);
	const { container, rerender } = render(reader(false));
	const detail = container.querySelector("[data-detail-dock]");
	expect(detail?.querySelector("textarea")).toBeNull();
	rerender(reader(true));
	expect(detail).toContainElement(screen.getByRole("textbox", { name: "Message" }));
	expect(screen.getAllByRole("textbox", { name: "Message" })).toHaveLength(1);
	if (width === 320) expect(screen.queryByRole("navigation", { name: "Tabs" })).toBeNull();
	else expect(screen.getByRole("navigation", { name: "Tabs" })).toBeVisible();
});

test.each([600, 1178])("opening an auxiliary chat detail preserves one editable draft at %i px", (width) => {
	viewport(width);
	const chat = { ...props, desktop: true, tab: { ...props.tab, current: "ai" as const }, list: null, detailOpen: true };
	const { rerender } = render(<AppShell {...chat} />);
	const editor = screen.getByRole("textbox", { name: "Message" });
	const conversation = screen.getByText("Conversation content");
	fireEvent.change(editor, { target: { value: "unfinished" } });
	editor.focus();
	rerender(<AppShell {...chat} side={attachmentSide} />);
	expect(screen.getByText("Preview")).toBeVisible();
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.getByRole("textbox", { name: "Message" })).toBe(editor);
	expect(editor).toHaveFocus();
	expect(editor.closest("[inert]")).toBeNull();
	if (width === 1178) {
		expect(conversation.closest("[inert]")).toBeNull();
		expect(screen.getByRole("separator", { name: "Resize" })).toBeVisible();
		expect(screen.getByRole("tab", { name: "Attachment" })).toHaveAttribute("aria-selected", "true");
	} else {
		expect(conversation.closest("[inert]")).toHaveAttribute("aria-hidden", "true");
		expect(screen.queryByRole("separator", { name: "Resize" })).toBeNull();
		expect(screen.getByRole("button", { name: "Back" })).toBeVisible();
	}
	fireEvent.change(editor, { target: { value: "unfinished draft" } });
	rerender(<AppShell {...chat} />);
	expect(screen.getByText("Conversation content")).toBe(conversation);
	expect(conversation.closest("[inert]")).toBeNull();
	expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("unfinished draft");
});

test.each([
	[390, true],
	[820, true],
	[820, false],
	[1280, true],
] as const)("tab roots change without a departing composer or Back at %spx desktop=%s", (width, desktop) => {
	viewport(width);
	const back = vi.fn();
	const root = (current: AppShellProps["tab"]["current"]) => (
		<AppShell
			{...props}
			tab={{ ...props.tab, current }}
			desktop={desktop}
			list={current === "memory" ? props.list : null}
			locationKey={`/${current}`}
			onBack={back}
		/>
	);
	const { container, rerender } = render(root("ai"));
	for (const tab of ["memory", "tasks", "ai", "tasks", "memory", "ai"] as const) {
		rerender(root(tab));
		expect(container.querySelectorAll("textarea")).toHaveLength(1);
		expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
		if (tab !== "memory") expect(container.querySelector("[data-page-layer=detail]")).not.toHaveClass("slide-page");
		fireEvent.keyDown(window, { key: "Escape" });
		expect(back).not.toHaveBeenCalled();
	}
});

test.each([390, 820])("only a chat opened from the timeline takes an edge swipe at %spx", (width) => {
	viewport(width);
	const back = vi.fn();
	const bot = mainBot();
	const chat = (fromTimeline: boolean) => (
		<AppShell
			{...bot}
			tab={{ ...bot.tab, current: "ai" }}
			detailOpen={false}
			onBack={back}
			showContentBack={fromTimeline}
			locationKey="/ai"
		/>
	);
	const { rerender } = render(chat(false));
	for (const fromTimeline of [false, true]) {
		rerender(chat(fromTimeline));
		const panel = screen.getByRole("main").parentElement;
		if (!panel) throw new Error("Missing chat panel");
		Object.assign(panel, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: () => true });
		for (const type of ["pointerdown", "pointermove", "pointerup"]) {
			const event = new MouseEvent(type, { bubbles: true, clientX: type === "pointerdown" ? 1 : width - 10 });
			Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
			fireEvent(panel, event);
		}
		expect(back).toHaveBeenCalledTimes(fromTimeline ? 1 : 0);
	}
});

test("returning from a timeline detail keeps its exiting panel but releases Back immediately", () => {
	viewport(820);
	const back = vi.fn();
	const root = <AppShell {...props} onBack={back} />;
	const { rerender } = render(root);
	rerender(<AppShell {...props} detailOpen onBack={back} />);
	const detail = screen.getByRole("region", { name: "Back" });
	expect(detail).toHaveClass("slide-page");
	fireEvent.click(screen.getByRole("button", { name: "Back" }));
	rerender(root);
	expect(detail).toBeInTheDocument();
	expect(detail).toHaveAttribute("inert");
	fireEvent.keyDown(window, { key: "Escape" });
	expect(back).toHaveBeenCalledTimes(1);
});

test("a task opened from chat hides only its own list and keeps Back and manual reveal", () => {
	viewport(1280);
	const back = vi.fn();
	const page = (
		<AppShell
			{...props}
			desktop
			detailOpen
			onBack={back}
			showContentBack
			startWithListFolded
			locationKey="/tasks/one"
		/>
	);
	const { container, rerender } = render(page);
	const list = container.querySelector('[data-work-views-area="list"]');
	expect(list).toHaveAttribute("inert");
	fireEvent.click(screen.getByRole("button", { name: "Show list" }));
	expect(list).not.toHaveAttribute("inert");
	fireEvent.click(screen.getByRole("button", { name: "Hide list" }));
	expect(list).toHaveAttribute("inert");
	fireEvent.click(screen.getByRole("button", { name: "Back" }));
	expect(back).toHaveBeenCalledTimes(1);
	rerender(<AppShell {...props} desktop detailOpen locationKey="/tasks/two" />);
	expect(list).not.toHaveAttribute("inert");
});
