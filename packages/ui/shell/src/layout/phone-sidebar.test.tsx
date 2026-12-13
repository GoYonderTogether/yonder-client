// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { PhoneSidebar } from "./phone-sidebar.tsx";

vi.mock("motion/react", async (original) => ({
	...(await original<typeof import("motion/react")>()),
	useReducedMotion: () => true,
}));

test("the full-screen glass follows a drag from the list, resets on cancel and leaves vertical scroll alone", async () => {
	const close = vi.fn();
	const select = vi.fn();
	const { container } = render(
		<PhoneSidebar
			open
			onOpenChange={close}
			label="Menu"
			content={
				<button type="button" onClick={select}>
					Tasks
				</button>
			}
		/>,
	);
	const panel = screen.getByRole("dialog", { name: "Menu" });
	const glass = container.querySelector<HTMLElement>("[data-phone-sidebar] > .material-thick");
	const progress = () => Number(glass?.style.opacity);
	const row = screen.getByRole("button", { name: "Tasks" });
	expect(container.querySelector("[data-overlay-backdrop]")).toBeNull();
	panel.getBoundingClientRect = () => new DOMRect(0, 0, 320, 800);
	panel.setPointerCapture = vi.fn();
	panel.hasPointerCapture = () => false;
	const point = { button: 0, pointerId: 1, isPrimary: true, pointerType: "touch", clientX: 210, clientY: 300 };
	const drag = () => {
		fireEvent.pointerDown(row, point);
		fireEvent.pointerMove(panel, { ...point, clientX: 195 });
		fireEvent.pointerMove(panel, { ...point, clientX: 35 });
	};
	await waitFor(() => expect(progress()).toBe(1));
	fireEvent.pointerDown(row, point);
	fireEvent.pointerMove(panel, { ...point, clientX: 205, clientY: 180 });
	fireEvent.pointerUp(panel, point);
	expect(panel.setPointerCapture).not.toHaveBeenCalled();
	fireEvent.click(row);
	expect(select).toHaveBeenCalledTimes(1);
	drag();
	await waitFor(() => expect(progress()).toBe(0.5));
	fireEvent.pointerCancel(panel, point);
	await waitFor(() => expect(progress()).toBe(1));
	expect(close).not.toHaveBeenCalled();
	drag();
	fireEvent.pointerUp(panel, point);
	fireEvent.click(row);
	expect(select).toHaveBeenCalledTimes(1);
	expect(close).toHaveBeenCalledExactlyOnceWith(false);
});
