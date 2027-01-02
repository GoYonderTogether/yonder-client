// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { usePhotoGestures } from "../preview/use-photo-gestures.ts";

function Stage({
	id = "p1",
	canPrev = true,
	canNext = true,
	onSwipe,
	onTap,
	onClose,
}: {
	id?: string;
	canPrev?: boolean;
	canNext?: boolean;
	onSwipe: (delta: -1 | 1) => void;
	onTap?: () => void;
	onClose?: () => void;
}) {
	const { stageRef, scale, handlers } = usePhotoGestures({
		resetKey: id,
		canPrev,
		canNext,
		onSwipe,
		onTap,
		onClose,
	});
	return (
		<div ref={stageRef} data-testid="stage" data-scale={scale.toFixed(2)} {...handlers}>
			stage
		</div>
	);
}

test("double-click toggles zoom, wheel zooms, and keyboard arrows navigate", () => {
	const onSwipe = vi.fn();
	render(<Stage onSwipe={onSwipe} />);
	const stage = screen.getByTestId("stage");
	expect(stage).toHaveAttribute("data-scale", "1.00");

	fireEvent.doubleClick(stage, { clientX: 100, clientY: 100 });
	expect(Number(stage.getAttribute("data-scale"))).toBeCloseTo(2.5, 1);

	fireEvent.doubleClick(stage, { clientX: 100, clientY: 100 });
	expect(stage).toHaveAttribute("data-scale", "1.00");

	fireEvent.wheel(stage, { deltaY: -200, clientX: 100, clientY: 100 });
	expect(Number(stage.getAttribute("data-scale"))).toBeGreaterThan(1);

	fireEvent.keyDown(window, { key: "0" });
	expect(stage).toHaveAttribute("data-scale", "1.00");

	fireEvent.keyDown(window, { key: "ArrowRight" });
	fireEvent.keyDown(window, { key: "ArrowLeft" });
	expect(onSwipe).toHaveBeenNthCalledWith(1, 1);
	expect(onSwipe).toHaveBeenNthCalledWith(2, -1);
});

test("horizontal swipe navigates and pull-down closes", () => {
	const onSwipe = vi.fn();
	const onClose = vi.fn();
	render(<Stage onSwipe={onSwipe} onClose={onClose} />);
	const stage = screen.getByTestId("stage");

	// Horizontal swipe left -> next
	fireEvent.pointerDown(stage, { pointerId: 1, clientX: 250, clientY: 200 });
	fireEvent.pointerMove(stage, { pointerId: 1, clientX: 140, clientY: 205 });
	fireEvent.pointerUp(stage, { pointerId: 1, clientX: 140, clientY: 205 });
	expect(onSwipe).toHaveBeenCalledWith(1);

	// Pull-down -> dismiss
	fireEvent.pointerDown(stage, { pointerId: 2, clientX: 200, clientY: 150 });
	fireEvent.pointerMove(stage, { pointerId: 2, clientX: 202, clientY: 310 });
	fireEvent.pointerUp(stage, { pointerId: 2, clientX: 202, clientY: 310 });
	expect(onClose).toHaveBeenCalledTimes(1);
});

test("two-finger pinch zooms smoothly", () => {
	const onSwipe = vi.fn();
	render(<Stage onSwipe={onSwipe} />);
	const stage = screen.getByTestId("stage");

	fireEvent.pointerDown(stage, { pointerId: 1, clientX: 100, clientY: 200 });
	fireEvent.pointerDown(stage, { pointerId: 2, clientX: 200, clientY: 200 });
	fireEvent.pointerMove(stage, { pointerId: 2, clientX: 300, clientY: 200 });
	expect(Number(stage.getAttribute("data-scale"))).toBeCloseTo(2.0, 1);
	fireEvent.pointerUp(stage, { pointerId: 2, clientX: 300, clientY: 200 });
	fireEvent.pointerUp(stage, { pointerId: 1, clientX: 100, clientY: 200 });
	expect(Number(stage.getAttribute("data-scale"))).toBeCloseTo(2.0, 1);
	expect(onSwipe).not.toHaveBeenCalled();
});
