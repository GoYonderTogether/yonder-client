// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useChromeSize } from "./use-chrome-size.ts";

afterEach(() => {
	delete document.documentElement.dataset.nativeMobile;
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function Frame({ onHeightChange }: { onHeightChange?: (height: number) => void }) {
	const ref = useChromeSize("--native-dock-height", true, onHeightChange);
	return (
		<div data-testid="frame">
			<div ref={ref}>Composer</div>
		</div>
	);
}

test("native scroll clearance follows composer height and releases it on unmount", () => {
	document.documentElement.dataset.nativeMobile = "true";
	let resize = () => {};
	const disconnect = vi.fn();
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(update: () => void) {
				resize = update;
			}
			observe() {}
			disconnect = disconnect;
		},
	);
	const height = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ height: 96 } as DOMRect);
	const { unmount } = render(<Frame />);
	const frame = screen.getByTestId("frame");
	expect(frame.style.getPropertyValue("--native-dock-height")).toBe("96px");
	height.mockReturnValue({ height: 144 } as DOMRect);
	act(() => resize());
	expect(frame.style.getPropertyValue("--native-dock-height")).toBe("144px");
	unmount();
	expect(disconnect).toHaveBeenCalled();
	expect(frame.style.getPropertyValue("--native-dock-height")).toBe("");
});

test("browser geometry is left to the existing flex layout", () => {
	const observer = vi.fn();
	vi.stubGlobal("ResizeObserver", observer);
	render(<Frame />);
	expect(observer).not.toHaveBeenCalled();
	expect(screen.getByTestId("frame").style.getPropertyValue("--native-dock-height")).toBe("");
});

test("floating status observes browser dock height without changing native scroll clearance", () => {
	const onHeightChange = vi.fn();
	const disconnect = vi.fn();
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect = disconnect;
		},
	);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ height: 64 } as DOMRect);
	const { unmount } = render(<Frame onHeightChange={onHeightChange} />);
	expect(onHeightChange).toHaveBeenCalledWith(64);
	expect(screen.getByTestId("frame").style.getPropertyValue("--native-dock-height")).toBe("");
	unmount();
	expect(disconnect).toHaveBeenCalledOnce();
});

function Dock() {
	const ref = useChromeSize("--native-root-dock-height", true, undefined, true, "retain");
	return <div ref={ref} />;
}

test("a covered list keeps its measured dock clearance until the root dock returns", () => {
	const shell = (covered: boolean) => <div data-testid="root">{!covered && <Dock />}</div>;
	const measure = vi
		.spyOn(HTMLElement.prototype, "getBoundingClientRect")
		.mockReturnValue({ height: 72.5625 } as DOMRect);
	const { rerender } = render(shell(false));
	const height = () => screen.getByTestId("root").style.getPropertyValue("--native-root-dock-height");
	expect(height()).toBe("72.5625px");
	rerender(shell(true));
	expect(height()).toBe("72.5625px");
	measure.mockReturnValue({ height: 86 } as DOMRect);
	rerender(shell(false));
	expect(height()).toBe("86px");
});
