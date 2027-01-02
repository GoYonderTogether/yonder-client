// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { PhotoEditor } from "./photo-editor.tsx";

afterEach(() => {
	vi.restoreAllMocks();
});

function setupImageMock() {
	vi.stubGlobal(
		"Image",
		class {
			naturalWidth = 400;
			naturalHeight = 300;
			width = 400;
			height = 300;
			crossOrigin = "";
			onload: ((ev: Event) => void) | null = null;
			onerror: ((ev: Event) => void) | null = null;
			set src(_val: string) {
				queueMicrotask(() => this.onload?.(new Event("load")));
			}
		},
	);
	const ctx = {
		save: vi.fn(),
		restore: vi.fn(),
		translate: vi.fn(),
		rotate: vi.fn(),
		scale: vi.fn(),
		drawImage: vi.fn(),
		clearRect: vi.fn(),
		beginPath: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		stroke: vi.fn(),
		strokeStyle: "",
		lineWidth: 1,
		lineCap: "round",
		lineJoin: "round",
	};
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
	vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
		cb(new Blob(["edited-jpeg"], { type: "image/jpeg" }));
	});
	return ctx;
}

test("PhotoEditor unifies Undo/Redo across Crop and Brush, uses a 90° rotate icon, and omits duplicate Reset", async () => {
	const ctx = setupImageMock();
	const onCancel = vi.fn();
	const onComplete = vi.fn();
	const i18n = createI18n("en");
	render(
		<I18nextProvider i18n={i18n}>
			<PhotoEditor src="blob:test" onCancel={onCancel} onComplete={onComplete} />
		</I18nextProvider>,
	);

	const done = screen.getByRole("button", { name: "Done" });
	await waitFor(() => expect(done).toBeEnabled());

	// Removed tools, verbose text labels, and duplicate Reset button must not be present
	expect(screen.queryByRole("tab", { name: "Emoji" })).toBeNull();
	expect(screen.queryByRole("tab", { name: "Text" })).toBeNull();
	expect(screen.queryByRole("tab", { name: "Mosaic" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Free" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();

	const cropTab = screen.getByRole("tab", { name: "Crop" });
	const brushTab = screen.getByRole("tab", { name: "Draw" });
	expect(cropTab.textContent).toBe("");
	expect(brushTab.textContent).toBe("");
	expect(cropTab).toHaveAttribute("aria-selected", "true");

	const undo = screen.getByRole("button", { name: "Undo" });
	const redo = screen.getByRole("button", { name: "Redo" });
	expect(undo).toBeDisabled();
	expect(redo).toBeDisabled();

	// Rotate 90° icon carries "90" numeral and participates in unified Undo/Redo
	const rotate = screen.getByRole("button", { name: "Rotate" });
	expect(rotate.textContent).toContain("90");
	fireEvent.click(rotate);
	expect(undo).toBeEnabled();

	// Flip horizontal
	const flip = screen.getByRole("button", { name: "Flip horizontal" });
	expect(flip).toHaveAttribute("aria-pressed", "false");
	fireEvent.click(flip);
	expect(flip).toHaveAttribute("aria-pressed", "true");
	expect(ctx.scale).toHaveBeenCalledWith(-1, 1);

	// Straighten slider keyboard + pointer drag
	const slider = screen.getByRole("slider", { name: "Straighten" });
	expect(slider).toHaveAttribute("aria-valuenow", "0");
	fireEvent.keyDown(slider, { key: "ArrowRight" });
	expect(slider).toHaveAttribute("aria-valuenow", "1");
	fireEvent.pointerDown(slider, { pointerId: 2, clientX: 100 });
	fireEvent.pointerMove(slider, { pointerId: 2, clientX: 68 });
	fireEvent.pointerUp(slider, { pointerId: 2, clientX: 68 });
	const draggedAngle = Number(slider.getAttribute("aria-valuenow"));
	expect(draggedAngle).toBeGreaterThan(1);

	// Aspect lock toggle
	const ratio11 = screen.getByRole("button", { name: "1:1" });
	fireEvent.click(ratio11);
	expect(ratio11).toHaveAttribute("aria-pressed", "true");

	// Undo walks back through aspect -> drag -> key -> flip -> rotate
	fireEvent.click(undo);
	expect(ratio11).toHaveAttribute("aria-pressed", "false");
	fireEvent.click(undo);
	expect(slider).toHaveAttribute("aria-valuenow", "1");
	fireEvent.click(undo);
	expect(slider).toHaveAttribute("aria-valuenow", "0");
	fireEvent.click(undo);
	expect(flip).toHaveAttribute("aria-pressed", "false");
	fireEvent.click(undo);
	expect(undo).toBeDisabled();
	expect(redo).toBeEnabled();

	// Redo restores rotate
	fireEvent.click(redo);
	expect(undo).toBeEnabled();

	// Switch to Brush tab, draw a stroke, test Undo/Redo
	fireEvent.click(brushTab);
	const canvas = document.querySelector("canvas");
	if (!canvas) throw new Error("Missing canvas");
	vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
		left: 0,
		top: 0,
		width: 400,
		height: 300,
		right: 400,
		bottom: 300,
		x: 0,
		y: 0,
		toJSON: () => ({}),
	});
	fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 50, clientY: 50 });
	fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 120, clientY: 90 });
	fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 120, clientY: 90 });
	expect(ctx.stroke).toHaveBeenCalled();
	expect(redo).toBeDisabled();

	fireEvent.click(undo);
	expect(redo).toBeEnabled();
	fireEvent.click(redo);
	expect(undo).toBeEnabled();

	// Export final JPEG
	fireEvent.click(done);
	await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
	expect(onComplete.mock.calls[0]?.[0]).toBeInstanceOf(Blob);
	expect(onCancel).not.toHaveBeenCalled();
});
