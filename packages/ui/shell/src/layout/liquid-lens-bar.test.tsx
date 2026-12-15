// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LiquidLensBar, type LiquidLensItem } from "./liquid-lens-bar.tsx";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const CELL = 100;

/** A track three cells wide, each cell `CELL` wide, laid out left to right from x = 0. */
function layout() {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
		const box = (left: number, width: number) =>
			({ left, right: left + width, top: 0, bottom: 48, width, height: 48, x: left, y: 0 }) as DOMRect;
		if (this.matches("[data-liquid-track]")) return box(0, CELL * 3);
		const cell = this.closest<HTMLElement>("[data-liquid-cell]");
		if (cell) return box(Number(cell.dataset.liquidCell) * CELL, CELL);
		return box(0, 0);
	});
}

function bar(selected: string, onSelect = vi.fn()) {
	const items: LiquidLensItem[] = ["a", "b", "c"].map((id) => ({
		id,
		label: id.toUpperCase(),
		selected: id === selected,
		onSelect: () => onSelect(id),
		render: (layer) => <span>{`${id}-${layer}`}</span>,
	}));
	render(<LiquidLensBar items={items} ariaLabel="Tabs" />);
	const track = screen.getByRole("navigation", { name: "Tabs" }).querySelector("[data-liquid-track]");
	if (!track) throw new Error("the bar rendered no track");
	return { onSelect, track };
}

/** The click a browser sends after a touch or a mouse press; a keyboard's has detail 0. */
const followUpClick = { detail: 1 };

const pointer = (_type: "pointerDown" | "pointerMove" | "pointerUp", clientX: number, clientY = 24) =>
	({ button: 0, pointerId: 1, clientX, clientY }) as const;

test("tapping the cell already shown is still a request to go there", () => {
	layout();
	const { onSelect, track } = bar("a");
	fireEvent.pointerDown(track, pointer("pointerDown", 50));
	fireEvent.pointerUp(track, pointer("pointerUp", 50));
	fireEvent.click(screen.getByRole("button", { name: "A" }), followUpClick);
	expect(onSelect.mock.calls).toEqual([["a"]]);
});

test.each([0, 6])("a tap drifting %i pixels inside a new cell selects it once", (drift) => {
	layout();
	const { onSelect, track } = bar("a");
	fireEvent.pointerDown(track, pointer("pointerDown", 150));
	if (drift) fireEvent.pointerMove(track, pointer("pointerMove", 150 + drift));
	fireEvent.pointerUp(track, pointer("pointerUp", 150 + drift));
	fireEvent.click(screen.getByRole("button", { name: "B" }), followUpClick);
	expect(onSelect.mock.calls).toEqual([["b"]]);
});

test("crossing into another cell selects it while the finger is still down", () => {
	layout();
	const { onSelect, track } = bar("a");
	fireEvent.pointerDown(track, pointer("pointerDown", 50));
	fireEvent.pointerMove(track, pointer("pointerMove", 150));
	expect(onSelect.mock.calls).toEqual([["b"]]);
	// The finger is 300px above the bar: only its x matters.
	fireEvent.pointerMove(track, pointer("pointerMove", 250, -300));
	expect(onSelect.mock.calls).toEqual([["b"], ["c"]]);
	// Staying inside the same cell never selects twice.
	fireEvent.pointerMove(track, pointer("pointerMove", 270, -300));
	expect(onSelect.mock.calls).toEqual([["b"], ["c"]]);
	fireEvent.pointerUp(track, pointer("pointerUp", 270, -300));
	expect(onSelect.mock.calls).toEqual([["b"], ["c"]]);
});

test("a second finger cannot steal the lens, and moves use the geometry measured at press", () => {
	layout();
	const { track, onSelect } = bar("a");
	fireEvent.pointerDown(track, pointer("pointerDown", 50));
	fireEvent.pointerDown(track, { ...pointer("pointerDown", 250), pointerId: 2 });
	const reads = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
	reads.mockClear();
	fireEvent.pointerMove(track, pointer("pointerMove", 150));
	fireEvent.pointerMove(track, pointer("pointerMove", 160));
	expect(reads).not.toHaveBeenCalled();
	expect(onSelect.mock.calls).toEqual([["b"]]);
	fireEvent.lostPointerCapture(track, pointer("pointerMove", 160));
	expect(screen.getByRole("navigation")).not.toHaveAttribute("data-lifted");
});

test("the lens lifts on touch down and drops on release, including a cancelled touch", () => {
	layout();
	const { track } = bar("a");
	const nav = screen.getByRole("navigation", { name: "Tabs" });
	expect(nav).not.toHaveAttribute("data-lifted");
	fireEvent.pointerDown(track, pointer("pointerDown", 150));
	expect(nav).toHaveAttribute("data-lifted");
	fireEvent.pointerCancel(track, pointer("pointerMove", 150));
	expect(nav).not.toHaveAttribute("data-lifted");
});

test("a cancelled drag selects nothing new", () => {
	layout();
	const { onSelect, track } = bar("b");
	fireEvent.pointerDown(track, pointer("pointerDown", 150));
	fireEvent.pointerMove(track, pointer("pointerMove", 250));
	fireEvent.pointerCancel(track, pointer("pointerMove", 250));
	// The crossing asked for the page; a cancel adds nothing and the click that follows is ignored.
	fireEvent.click(screen.getByRole("button", { name: "C" }), followUpClick);
	expect(onSelect.mock.calls).toEqual([["c"]]);
});

test("the keyboard still selects a cell", () => {
	layout();
	const { onSelect } = bar("a");
	fireEvent.click(screen.getByRole("button", { name: "B" }));
	expect(onSelect.mock.calls).toEqual([["b"]]);
});

test("the navigation contains only a tab track and its moving selection", () => {
	layout();
	const { track } = bar("a");
	const nav = screen.getByRole("navigation", { name: "Tabs" });
	expect(nav.children).toHaveLength(2);
	expect(nav.firstElementChild).toBe(track);
	expect(nav.lastElementChild).toHaveAttribute("data-liquid-lens");
	expect(nav.lastElementChild).toHaveAttribute("aria-hidden", "true");
	expect(screen.getAllByText("a-base")).toHaveLength(1);
	expect(screen.getAllByText("a-lens")).toHaveLength(1);
	expect(screen.getByRole("button", { name: "A" })).toHaveAttribute("aria-current", "page");
});

test("dragging away and back does not open a tab menu", () => {
	layout();
	const onReselect = vi.fn();
	const items = ["ai", "tasks"].map((id) => ({
		id,
		label: id,
		selected: id === "ai",
		onReselect,
		onSelect: vi.fn(),
		render: () => id,
	}));
	render(<LiquidLensBar items={items} ariaLabel="Tabs" />);
	const track = screen.getByRole("list");
	fireEvent.pointerDown(track, pointer("pointerDown", 50));
	fireEvent.pointerMove(track, pointer("pointerMove", 150));
	fireEvent.pointerMove(track, pointer("pointerMove", 50));
	fireEvent.pointerUp(track, pointer("pointerUp", 50));
	expect(onReselect).not.toHaveBeenCalled();
	fireEvent.pointerDown(track, pointer("pointerDown", 50));
	fireEvent.pointerUp(track, pointer("pointerUp", 50));
	expect(onReselect).toHaveBeenCalledOnce();
});
