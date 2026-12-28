// @vitest-environment jsdom
/**
 * The overlay is layer three, so its test lives here: it is a modal on a wide viewport, a sheet on
 * a narrow one, and every exit (Esc, the close button, a click outside) goes through one callback.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ShellProvider } from "../layout/shell-context.tsx";
import { useDismiss } from "../navigation/use-dismiss.ts";
import { ConfirmDialog } from "./confirm-dialog.tsx";
import { Overlay } from "./overlay.tsx";

const motionPreference = vi.hoisted(() => ({ reduced: false }));
vi.mock("motion/react", async (original) => ({
	...(await original<typeof import("motion/react")>()),
	useReducedMotion: () => motionPreference.reduced,
}));
beforeEach(() => {
	motionPreference.reduced = false;
});

function DetailWithOverlay({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
	useDismiss(true, onBack);
	return (
		<Overlay open onClose={onClose} title="Confirm" mode="mobile">
			<p>content</p>
		</Overlay>
	);
}

describe("Overlay", () => {
	test("renders nothing when closed", () => {
		const { container } = render(
			<Overlay open={false} onClose={() => {}} title="Me" mode="wide">
				<p>content</p>
			</Overlay>,
		);
		expect(container).toBeEmptyDOMElement();
	});

	test("is a labelled modal dialog when open", () => {
		render(
			<Overlay open onClose={() => {}} title="Me" mode="wide">
				<p>content</p>
			</Overlay>,
		);
		const dialog = screen.getByRole("dialog", { name: "Me" });
		expect(dialog).toHaveAttribute("aria-modal", "true");
		expect(dialog.closest("[data-theme]")).toBeNull();
	});

	test("Escape closes it, the same exit as the back button", () => {
		const onClose = vi.fn();
		render(
			<Overlay open onClose={onClose} title="Me" mode="mobile">
				<p>content</p>
			</Overlay>,
		);
		act(() => {
			fireEvent.keyDown(window, { key: "Escape" });
		});
		expect(onClose).toHaveBeenCalled();
	});

	test("Escape closes the overlay before the underlying detail", () => {
		const onBack = vi.fn();
		const onClose = vi.fn();
		render(<DetailWithOverlay onBack={onBack} onClose={onClose} />);
		fireEvent.keyDown(window, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onBack).not.toHaveBeenCalled();
	});

	test("the close button closes it", () => {
		const onClose = vi.fn();
		render(
			<Overlay open onClose={onClose} title="Me" mode="wide">
				<p>content</p>
			</Overlay>,
		);
		// The panel's own close control is the last one; the first is the backdrop.
		const buttons = screen.getAllByRole("button", { name: "close" });
		fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
		expect(onClose).toHaveBeenCalled();
	});

	test("a click on the backdrop closes it", () => {
		const onClose = vi.fn();
		render(
			<Overlay open onClose={onClose} title="Me" mode="wide">
				<p>content</p>
			</Overlay>,
		);
		const backdrop = document.body.querySelector('button[aria-label="close"]') as HTMLElement;
		fireEvent.click(backdrop);
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});

test("footer stays outside the modal's scroll body and participates in its focus loop", () => {
	render(
		<Overlay open onClose={() => {}} title="Create" mode="wide" footer={<button type="button">Create</button>}>
			<input aria-label="Name" />
		</Overlay>,
	);
	const first = screen.getAllByRole("button", { name: "close" })[1] as HTMLElement;
	const last = screen.getByRole("button", { name: "Create" });
	const body = screen.getByRole("textbox", { name: "Name" }).closest("[data-overlay-body]");
	const footer = last.closest("[data-overlay-footer]");
	expect(body?.nextElementSibling).toBe(footer);
	expect(footer).not.toHaveClass("border-t");
	last.focus();
	fireEvent.keyDown(last, { key: "Tab" });
	expect(first).toHaveFocus();
	fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
	expect(last).toHaveFocus();
});

describe("alert overlay", () => {
	test("has no header row and no close button, but keeps its accessible name", () => {
		const onClose = vi.fn();
		render(
			<Overlay open onClose={onClose} title="Delete the report?" mode="wide" size="alert">
				<p>content</p>
			</Overlay>,
		);
		const dialog = screen.getByRole("dialog", { name: "Delete the report?" });
		expect(dialog.querySelector("[data-frame-header]")).toBeNull();
		expect(within(dialog).queryByRole("button", { name: "close" })).not.toBeInTheDocument();
		const heading = dialog.querySelector("h2");
		expect(heading).toHaveClass("sr-only");
		expect(heading).toHaveTextContent("Delete the report?");
	});

	test("keeps every exit: Escape, the backdrop, the system back", () => {
		const onClose = vi.fn();
		render(
			<Overlay open onClose={onClose} title="Delete the report?" mode="wide" size="alert">
				<p>content</p>
			</Overlay>,
		);
		act(() => {
			fireEvent.keyDown(window, { key: "Escape" });
		});
		expect(onClose).toHaveBeenCalledTimes(1);
		fireEvent.click(document.body.querySelector("[data-overlay-backdrop]") as HTMLElement);
		expect(onClose).toHaveBeenCalledTimes(2);
	});
});

test("mobile contact navigation exposes a back control without changing desktop close", () => {
	const onClose = vi.fn();
	const view = render(
		<Overlay open onClose={onClose} title="Add contacts" mode="mobile" mobileBackLabel="Back">
			<p>content</p>
		</Overlay>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Back" }));
	expect(onClose).toHaveBeenCalledOnce();
	view.rerender(
		<Overlay open onClose={onClose} title="Add contacts" mode="wide" mobileBackLabel="Back">
			<p>content</p>
		</Overlay>,
	);
	expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
});

test("a bottom sheet keeps body scrolling and uses its handle for dismissal", async () => {
	const onClose = vi.fn();
	render(
		<Overlay open onClose={onClose} title="Connect" mode="mobile" mobilePresentation="sheet">
			<div data-testid="body">Long content</div>
		</Overlay>,
	);
	const dialog = screen.getByRole("dialog", { name: "Connect" });
	vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({ top: 0, left: 0, width: 390, height: 400 } as DOMRect);
	Object.assign(dialog, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: () => true });
	const pointer = (target: HTMLElement, type: string, y: number) => {
		const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: 20, clientY: y });
		Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
		fireEvent(target, event);
	};
	expect(dialog).toHaveAttribute("data-page-side", "bottom");
	expect(dialog).toHaveStyle({ touchAction: "auto" });
	const body = screen.getByTestId("body");
	pointer(body, "pointerdown", 100);
	pointer(body, "pointermove", 300);
	pointer(body, "pointerup", 300);
	expect(onClose).not.toHaveBeenCalled();
	const handle = dialog.querySelector("[data-sheet-handle]") as HTMLElement;
	expect(handle).toHaveClass("touch-none");
	// Motion applies pointer moves on animation frames, so each step waits for one.
	const frame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
	pointer(handle, "pointerdown", 10);
	pointer(handle, "pointermove", 30);
	await frame();
	pointer(handle, "pointermove", 230);
	await frame();
	pointer(handle, "pointerup", 230);
	await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});

function DismissibleOverlay({ mode }: { mode: "wide" | "medium" | "compact" | "mobile" }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<button type="button" onClick={() => setOpen(true)}>
				Open
			</button>
			<Overlay open={open} onClose={() => setOpen(false)} title="Dismiss test" mode={mode}>
				<p>Dialog content</p>
			</Overlay>
		</>
	);
}

test.each(
	(["wide", "medium", "compact", "mobile"] as const).flatMap((mode) =>
		[false, true].map((reduced) => ({ mode, reduced })),
	),
)(
	"$mode controlled overlay closes and reopens through every exit (reduced motion: $reduced)",
	async ({ mode, reduced }) => {
		motionPreference.reduced = reduced;
		render(<DismissibleOverlay mode={mode} />);
		for (const exit of ["close", "backdrop", "Escape"]) {
			for (let attempt = 0; attempt < 2; attempt++) {
				fireEvent.click(screen.getByRole("button", { name: "Open" }));
				expect(screen.getByRole("dialog", { name: "Dismiss test" })).toBeInTheDocument();
				if (exit === "Escape") fireEvent.keyDown(window, { key: "Escape" });
				else fireEvent.click(screen.getAllByRole("button", { name: "close" })[exit === "close" ? 1 : 0] as HTMLElement);
				await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeInTheDocument());
			}
		}
	},
);

test("the scrim leaves the instant the overlay is asked to close, before the panel has finished leaving", async () => {
	render(<DismissibleOverlay mode="mobile" />);
	fireEvent.click(screen.getByRole("button", { name: "Open" }));
	expect(document.querySelector("[data-overlay-backdrop]")).toBeInTheDocument();
	fireEvent.keyDown(window, { key: "Escape" });
	expect(document.querySelector("[data-overlay-backdrop]")).not.toBeInTheDocument();
	await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeInTheDocument());
});

describe("ConfirmDialog", () => {
	const base = {
		open: true,
		title: "Delete the report?",
		body: "Deleted reports cannot be recovered.",
		confirmLabel: "Delete",
		cancelLabel: "Cancel",
		closeLabel: "close",
		backLabel: "Back",
		onConfirm: () => {},
		onCancel: () => {},
	};

	test("danger is the default: no decorative icon and a solid destructive confirm", () => {
		render(<ConfirmDialog {...base} />);
		const dialog = screen.getByRole("dialog", { name: "Delete the report?" });
		expect(dialog.querySelector("svg")).toBeNull();
		expect(dialog.querySelector("[data-overlay-footer] button:last-child")).toHaveClass("bg-[var(--color-danger)]");
		expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass("bg-[var(--color-bg-subtle)]");
	});

	test("primary tone swaps the confirm to the accent without a decorative icon", () => {
		render(<ConfirmDialog {...base} tone="primary" confirmLabel="Restart" />);
		const dialog = screen.getByRole("dialog", { name: "Delete the report?" });
		expect(dialog.querySelector("svg")).toBeNull();
		expect(dialog.querySelector("[data-overlay-footer] button:last-child")).toHaveClass("bg-[var(--color-accent)]");
	});

	test("has two equal buttons, cancel on the left, and no header or X", () => {
		render(<ConfirmDialog {...base} />);
		const dialog = screen.getByRole("dialog", { name: "Delete the report?" });
		const footer = dialog.querySelector("[data-overlay-footer]") as HTMLElement;
		expect(
			within(footer)
				.getAllByRole("button")
				.map((button) => button.textContent),
		).toEqual(["Cancel", "Delete"]);
		expect(dialog.querySelector("[data-frame-header]")).toBeNull();
		expect(within(dialog).queryByRole("button", { name: "close" })).not.toBeInTheDocument();
	});

	test("body is optional", () => {
		const { body: _body, ...withoutBody } = base;
		render(<ConfirmDialog {...withoutBody} />);
		const dialog = screen.getByRole("dialog", { name: "Delete the report?" });
		expect(dialog).toBeInTheDocument();
		expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
		expect(within(dialog).getByRole("button", { name: "Delete" })).toBeInTheDocument();
	});

	test("a phone keeps it centered without a sheet handle and both buttons work", () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		render(
			<ShellProvider value={{ mode: "mobile", left: null, meOpen: false }}>
				<ConfirmDialog {...base} onConfirm={onConfirm} onCancel={onCancel} />
			</ShellProvider>,
		);
		const dialog = screen.getByRole("dialog", { name: "Delete the report?" });
		expect(dialog).not.toHaveAttribute("data-page-side", "bottom");
		expect(dialog.querySelector("[data-sheet-handle]")).toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
		expect(onCancel).toHaveBeenCalledTimes(1);
		expect(onConfirm).toHaveBeenCalledTimes(1);
	});

	test("Escape still cancels on a phone", () => {
		const onCancel = vi.fn();
		render(
			<ShellProvider value={{ mode: "mobile", left: null, meOpen: false }}>
				<ConfirmDialog {...base} onCancel={onCancel} />
			</ShellProvider>,
		);
		act(() => {
			fireEvent.keyDown(window, { key: "Escape" });
		});
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	test("busy blocks Escape, backdrop close, and both buttons", () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		render(<ConfirmDialog {...base} busy onConfirm={onConfirm} onCancel={onCancel} />);
		act(() => {
			fireEvent.keyDown(window, { key: "Escape" });
		});
		const backdrop = document.querySelector('button[aria-label="close"]');
		expect(backdrop).not.toBeNull();
		fireEvent.click(backdrop as HTMLElement);
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		fireEvent.click(screen.getByRole("button", { name: "Delete" }));
		expect(onCancel).not.toHaveBeenCalled();
		expect(onConfirm).not.toHaveBeenCalled();
	});
});

describe("Overlay", () => {
	test("size='alert' with mobilePresentation='sheet' still opens at the bottom on mobile", () => {
		render(
			<ShellProvider value={{ mode: "mobile", left: null, meOpen: false }}>
				<Overlay
					open
					title="Sheet alert"
					closeLabel="close"
					mode="mobile"
					size="alert"
					mobilePresentation="sheet"
					onClose={() => {}}
				>
					<p>Body</p>
				</Overlay>
			</ShellProvider>,
		);
		const dialog = screen.getByRole("dialog", { name: "Sheet alert" });
		expect(dialog).toHaveAttribute("data-page-side", "bottom");
		expect(dialog.querySelector("[data-sheet-handle]")).not.toBeNull();
	});
});
