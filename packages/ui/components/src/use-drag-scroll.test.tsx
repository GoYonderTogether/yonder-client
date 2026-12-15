// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { useDragScroll } from "@yonder/ui-components";
import { createRef, type RefObject } from "react";
import { expect, test, vi } from "vitest";

function Strip({
	axis,
	ref,
	clicked,
}: {
	axis: "x" | "y";
	ref: RefObject<HTMLDivElement | null>;
	clicked: () => void;
}) {
	return (
		<div ref={useDragScroll(axis, ref)}>
			<button type="button" onClick={clicked}>
				<img alt="Bot" />
			</button>
			<input type="radio" />
			<input type="text" />
		</div>
	);
}

function strip(axis: "x" | "y" = "x") {
	const clicked = vi.fn();
	const ref = createRef<HTMLDivElement>();
	const view = render(<Strip axis={axis} ref={ref} clicked={clicked} />);
	const el = ref.current;
	if (!el) throw new Error("Missing strip ref");
	let left = 0;
	Object.defineProperties(el, {
		scrollWidth: { value: 300 },
		clientWidth: { value: 100 },
		scrollHeight: { value: axis === "y" ? 300 : 100 },
		clientHeight: { value: 100 },
		scrollLeft: {
			get: () => left,
			set: (x: number) => {
				left = Math.max(0, Math.min(200, x));
			},
		},
	});
	return { ref, el, clicked, view, image: view.getByRole("img") };
}

function pointer(target: Element, type: string, options: MouseEventInit = {}, pointerType = "mouse") {
	fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, ...options }), { pointerType, pointerId: 1 }));
}

test("drag from image, suppress accidental click, preserve keyboard and next tap", () => {
	const { el, clicked, image } = strip();
	pointer(image, "pointerdown", { clientX: 80 });
	expect(fireEvent.dragStart(image)).toBe(false);
	pointer(document.body, "pointermove", { clientX: 20 });
	pointer(image, "pointerup");
	expect(el.scrollLeft).toBe(60);
	fireEvent.click(image, { detail: 0 });
	fireEvent.click(image, { detail: 1 });
	expect(clicked).toHaveBeenCalledTimes(1);
	pointer(image, "pointerdown");
	pointer(image, "pointermove", { clientX: 3 });
	pointer(image, "pointerup");
	fireEvent.click(image, { detail: 1 });
	expect(clicked).toHaveBeenCalledTimes(2);
});

test("cross-axis drag does not activate avatar", () => {
	const { el, image, clicked } = strip();
	pointer(image, "pointerdown");
	pointer(image, "pointermove", { clientY: 50 });
	pointer(image, "pointerup");
	fireEvent.click(image, { detail: 1 });
	expect(clicked).not.toHaveBeenCalled();
	expect(el.scrollLeft).toBe(0);
});

test("vertical radio drag stops on cancel and unmount, native wheel retained", () => {
	const { el, view, ref } = strip("y");
	const radio = view.getByRole("radio");
	pointer(radio, "pointerdown", { clientY: 90 });
	pointer(radio, "pointermove", { clientY: 45 });
	pointer(radio, "pointercancel");
	pointer(radio, "pointermove", { clientY: 10 });
	expect(el.scrollTop).toBe(45);
	expect(fireEvent.wheel(el, { deltaY: 20 })).toBe(true);
	pointer(radio, "pointerdown", { clientY: 90 });
	view.unmount();
	pointer(document.body, "pointermove");
	expect(ref.current).toBeNull();
	expect(el.scrollTop).toBe(45);
});

test("touch, secondary button, ctrl-click and editable controls stay native", () => {
	const { el, image, view } = strip();
	pointer(image, "pointerdown", { clientX: 80 }, "touch");
	pointer(image, "pointermove", {}, "touch");
	for (const options of [{ button: 2 }, { ctrlKey: true }]) {
		pointer(image, "pointerdown", { clientX: 80, ...options });
		pointer(image, "pointermove");
	}
	pointer(view.getByRole("textbox"), "pointerdown", { clientX: 80 });
	pointer(image, "pointermove");
	expect(el.scrollLeft).toBe(0);
});

test("convert only unmodified vertical wheels and release both edges", () => {
	const { el } = strip();
	for (const init of [{ deltaX: 6 }, { ctrlKey: true }, { shiftKey: true }, { metaKey: true }])
		expect(fireEvent.wheel(el, { deltaY: 20, ...init })).toBe(true);
	expect(el.scrollLeft).toBe(0);
	expect(fireEvent.wheel(el, { deltaY: -1 })).toBe(true);
	expect(fireEvent.wheel(el, { deltaY: 2, deltaMode: 1 })).toBe(false);
	expect(el.scrollLeft).toBe(32);
	expect(fireEvent.wheel(el, { deltaY: 2, deltaMode: 2 })).toBe(false);
	expect(el.scrollLeft).toBe(200);
	expect(fireEvent.wheel(el, { deltaY: 1 })).toBe(true);
});
