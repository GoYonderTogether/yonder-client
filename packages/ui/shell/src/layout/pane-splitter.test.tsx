// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LIST_PANE_COLLAPSE_AT } from "../responsive/layout-mode.ts";
import { PaneSplitter } from "./pane-splitter.tsx";

beforeEach(() => {
	vi.stubGlobal("PointerEvent", MouseEvent);
	Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
	Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", { configurable: true, value: vi.fn() });
	Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { configurable: true, value: () => true });
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const noop = () => {};

function Split({ onDrag = noop, collapse }: { onDrag?: (active: boolean) => void; collapse?: () => void }) {
	const [width, resize] = useState(320);
	return (
		<PaneSplitter
			label="Resize"
			width={width}
			min={260}
			max={1000}
			onResize={resize}
			onDragChange={onDrag}
			collapse={collapse ? { at: LIST_PANE_COLLAPSE_AT, run: collapse } : undefined}
			onReset={() => resize(500)}
		/>
	);
}

test("Escape restores the pre-drag width before navigation, cancellation and unmount clean up", () => {
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	const onDrag = vi.fn();
	const navigation = vi.fn();
	window.addEventListener("keydown", navigation);
	const { unmount } = render(<Split onDrag={onDrag} />);
	const splitter = screen.getByRole("separator");
	fireEvent.pointerDown(splitter, { button: 0, clientX: 320 });
	fireEvent.pointerMove(splitter, { clientX: 700 });
	expect(splitter).toHaveAttribute("aria-valuenow", "700");
	fireEvent.keyDown(window, { key: "Escape" });
	expect(splitter).toHaveAttribute("aria-valuenow", "320");
	expect(navigation).not.toHaveBeenCalled();
	expect(onDrag).toHaveBeenLastCalledWith(false);
	fireEvent.pointerDown(splitter, { button: 0, clientX: 320 });
	fireEvent.pointerMove(splitter, { clientX: 800 });
	fireEvent.pointerCancel(splitter);
	expect(splitter).toHaveAttribute("aria-valuenow", "800");
	fireEvent.pointerDown(splitter, { button: 0, clientX: 800 });
	unmount();
	expect(onDrag).toHaveBeenLastCalledWith(false);
	window.removeEventListener("keydown", navigation);
});

test("pointer capture leaves focus in the editor and keyboard resizing remains available", () => {
	render(
		<>
			<input />
			<Split />
		</>,
	);
	const editor = screen.getByRole("textbox");
	const splitter = screen.getByRole("separator");
	editor.focus();
	fireEvent.pointerDown(splitter, { button: 0, clientX: 320 });
	fireEvent.pointerUp(splitter, { clientX: 400 });
	expect(editor).toHaveFocus();
	expect(splitter).toHaveAttribute("aria-valuenow", "400");
	splitter.focus();
	fireEvent.keyDown(splitter, { key: "ArrowRight" });
	expect(splitter).toHaveFocus();
	expect(splitter).toHaveAttribute("aria-valuenow", "416");
});

test("double click and Enter restore 50/50; keyboard reaches the full width", () => {
	render(<Split />);
	const splitter = screen.getByRole("separator");
	fireEvent.doubleClick(splitter);
	expect(splitter).toHaveAttribute("aria-valuenow", "500");
	fireEvent.keyDown(splitter, { key: "End" });
	expect(splitter).toHaveAttribute("aria-valuenow", "1000");
	fireEvent.keyDown(splitter, { key: "Enter" });
	expect(splitter).toHaveAttribute("aria-valuenow", "500");
});

test("dragging is immediate, limits do not rebound, and release uses the last pointer position", () => {
	render(<Split />);
	const splitter = screen.getByRole("separator");
	fireEvent.pointerDown(splitter, { button: 0, clientX: 320 });
	fireEvent.pointerMove(splitter, { clientX: 1250 });
	expect(splitter).toHaveAttribute("aria-valuenow", "1000");
	fireEvent.pointerUp(splitter, { clientX: 1250 });
	expect(splitter).toHaveAttribute("aria-valuenow", "1000");

	fireEvent.pointerDown(splitter, { button: 0, clientX: 1000 });
	fireEvent.pointerMove(splitter, { clientX: 180 });
	expect(splitter).toHaveAttribute("aria-valuenow", "260");
	fireEvent.pointerUp(splitter, { clientX: 293 });
	expect(splitter).toHaveAttribute("aria-valuenow", "293");
});

test("a foldable list preserves its visible width on capture loss and folds before release", () => {
	const fold = vi.fn();
	render(<Split collapse={fold} />);
	const axis = screen.getByRole("separator");
	fireEvent.pointerDown(axis, { button: 0, clientX: 320 });
	fireEvent.pointerMove(axis, { clientX: 282 });
	fireEvent.lostPointerCapture(axis);
	expect(axis).toHaveAttribute("aria-valuenow", "282");
	fireEvent.pointerDown(axis, { button: 0, clientX: 282 });
	fireEvent.pointerMove(axis, { clientX: 117 });
	expect(axis).toHaveAttribute("aria-valuenow", "260");
	expect(fold).not.toHaveBeenCalled();
	fireEvent.pointerMove(axis, { clientX: 116 });
	expect(fold).toHaveBeenCalledTimes(1);
	fireEvent.pointerUp(axis);
	expect(fold).toHaveBeenCalledTimes(1);
});
