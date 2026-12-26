// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { useFocusBackdrop } from "./use-focus-backdrop.ts";

function Harness({ exit }: { exit: () => void }) {
	const backdrop = useFocusBackdrop(exit);
	return (
		<div data-focus-space data-testid="space" {...backdrop}>
			<article data-message-id="one">
				<div className="message-bubble">body</div>
			</article>
			<button type="button">control</button>
		</div>
	);
}

test.each(["touch", "mouse"])("only an uninterrupted %s tap on empty space exits", (pointerType) => {
	const exit = vi.fn();
	const ui = render(<Harness exit={exit} />);
	const space = ui.getByTestId("space");
	Object.defineProperty(space, "clientWidth", { value: 400 });
	const pointer = { clientX: 20, clientY: 30, pointerId: 1, button: 0, isPrimary: true, pointerType };
	const tap = (target: HTMLElement, between?: () => void) => {
		fireEvent.pointerDown(target, pointer);
		between?.();
		fireEvent.pointerUp(target, pointer);
		fireEvent.click(target);
	};
	tap(ui.getByText("body"));
	tap(ui.getByText("control"));
	tap(space, () => fireEvent.pointerMove(space, { ...pointer, clientX: 45 }));
	tap(space, () => fireEvent.scroll(space));
	tap(space, () => fireEvent.wheel(space, { deltaY: 100 }));
	tap(space, () => fireEvent.pointerCancel(space, pointer));
	window.getSelection()?.selectAllChildren(ui.getByText("body"));
	tap(space);
	expect(window.getSelection()?.isCollapsed).toBe(true);
	expect(exit).not.toHaveBeenCalled();
	tap(space);
	expect(exit).toHaveBeenCalledTimes(1);
});
