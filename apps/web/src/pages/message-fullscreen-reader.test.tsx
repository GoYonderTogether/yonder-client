// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ShellProvider } from "@yonder/ui-shell";
import { afterEach, describe, expect, test, vi } from "vitest";
import { MessageFullscreenReader } from "./message-fullscreen-reader.tsx";
import { type MenuPoint, useLongPress } from "./use-long-press.ts";

function TestBubble({
	onOpen = vi.fn<(point: MenuPoint) => void>(),
	onDoubleTap = vi.fn<(bubble: HTMLElement) => void>(),
}: {
	onOpen?: ReturnType<typeof vi.fn<(point: MenuPoint) => void>>;
	onDoubleTap?: ReturnType<typeof vi.fn<(bubble: HTMLElement) => void>>;
}) {
	const { handlers } = useLongPress(onOpen, undefined, onDoubleTap);
	return (
		<div {...handlers} data-testid="row">
			<div className="message-bubble" data-testid="bubble">
				<span className="message-content">示例文本</span>
				<a href="https://example.com" data-testid="link">
					链接
				</a>
			</div>
		</div>
	);
}

afterEach(() => {
	window.getSelection()?.removeAllRanges();
	vi.restoreAllMocks();
});

describe("Mobile-only GPU WeChat-style bubble double-tap & fullscreen reader", () => {
	test("desktop mouse double-click does NOT trigger fullscreen reader (keeps native text selection)", () => {
		const onOpen = vi.fn<(point: MenuPoint) => void>();
		const onDoubleTap = vi.fn<(bubble: HTMLElement) => void>();
		render(<TestBubble onOpen={onOpen} onDoubleTap={onDoubleTap} />);

		fireEvent.doubleClick(screen.getByTestId("bubble"));
		expect(onDoubleTap).not.toHaveBeenCalled();
		expect(onOpen).not.toHaveBeenCalled();
	});

	test("MessageFullscreenReader renders nothing on desktop", () => {
		render(
			<ShellProvider value={{ desktop: true, mode: "wide", left: null, meOpen: false }}>
				<MessageFullscreenReader open origin={null} label="消息全文" onClose={vi.fn()}>
					<p data-testid="reader-text">正文内容</p>
				</MessageFullscreenReader>
			</ShellProvider>,
		);

		expect(screen.queryByRole("dialog")).toBeNull();
	});

	test("touch double-tap expands fullscreen reader instead of selectText menu", () => {
		const onOpen = vi.fn<(point: MenuPoint) => void>();
		const onDoubleTap = vi.fn<(bubble: HTMLElement) => void>();
		render(<TestBubble onOpen={onOpen} onDoubleTap={onDoubleTap} />);
		const bubble = screen.getByTestId("bubble");

		const down = () =>
			new PointerEvent("pointerdown", {
				bubbles: true,
				button: 0,
				pointerId: 1,
				pointerType: "touch",
				clientX: 10,
				clientY: 10,
				isPrimary: true,
			});
		const up = (timeStamp: number) => {
			const evt = new PointerEvent("pointerup", {
				bubbles: true,
				button: 0,
				pointerId: 1,
				pointerType: "touch",
				clientX: 10,
				clientY: 10,
				isPrimary: true,
			});
			Object.defineProperty(evt, "timeStamp", { value: timeStamp });
			return evt;
		};

		fireEvent(bubble, down());
		fireEvent(bubble, up(150));
		fireEvent(bubble, down());
		fireEvent(bubble, up(280));

		expect(onDoubleTap).toHaveBeenCalledTimes(1);
		expect(onDoubleTap).toHaveBeenCalledWith(bubble);
		expect(onOpen).not.toHaveBeenCalled();
	});

	test("mobile fullscreen view closes on clean tap and Escape, ignoring dragged taps, links, and active selection", () => {
		const onClose = vi.fn();
		const { rerender } = render(
			<ShellProvider value={{ desktop: false, mode: "mobile", left: null, meOpen: false }}>
				<MessageFullscreenReader open origin={null} label="消息全文" onClose={onClose}>
					<p data-testid="mobile-text">移动端正文</p>
					<a href="https://example.com" data-testid="mobile-link" onClick={(e) => e.preventDefault()}>
						链接
					</a>
				</MessageFullscreenReader>
			</ShellProvider>,
		);

		expect(
			screen
				.getByRole("dialog", { name: "消息全文" })
				.closest("[data-message-fullscreen]")
				?.getAttribute("data-message-fullscreen"),
		).toBe("mobile");

		// Dragged tap (scrolling) does not close
		fireEvent.pointerDown(screen.getByTestId("mobile-text"), { isPrimary: true, clientX: 20, clientY: 20 });
		fireEvent.click(screen.getByTestId("mobile-text"), { clientX: 20, clientY: 60 });
		expect(onClose).not.toHaveBeenCalled();

		// Link click does not close
		fireEvent.pointerDown(screen.getByTestId("mobile-link"), { isPrimary: true, clientX: 10, clientY: 10 });
		fireEvent.click(screen.getByTestId("mobile-link"), { clientX: 10, clientY: 10 });
		expect(onClose).not.toHaveBeenCalled();

		// Active selection does not close
		const selSpy = vi.spyOn(window, "getSelection").mockReturnValue({
			toString: () => "移动端",
		} as unknown as Selection);
		fireEvent.pointerDown(screen.getByTestId("mobile-text"), { isPrimary: true, clientX: 20, clientY: 20 });
		fireEvent.click(screen.getByTestId("mobile-text"), { clientX: 20, clientY: 20 });
		expect(onClose).not.toHaveBeenCalled();
		selSpy.mockRestore();

		// Clean tap closes
		fireEvent.pointerDown(screen.getByTestId("mobile-text"), { isPrimary: true, clientX: 20, clientY: 20 });
		fireEvent.click(screen.getByTestId("mobile-text"), { clientX: 21, clientY: 21 });
		expect(onClose).toHaveBeenCalledTimes(1);

		// Remount and verify Escape closes via useDismiss
		onClose.mockClear();
		rerender(
			<ShellProvider value={{ desktop: false, mode: "mobile", left: null, meOpen: false }}>
				<MessageFullscreenReader open={false} origin={null} label="消息全文" onClose={onClose}>
					<p data-testid="mobile-text">移动端正文</p>
				</MessageFullscreenReader>
			</ShellProvider>,
		);
		rerender(
			<ShellProvider value={{ desktop: false, mode: "mobile", left: null, meOpen: false }}>
				<MessageFullscreenReader open origin={null} label="消息全文" onClose={onClose}>
					<p data-testid="mobile-text">移动端正文</p>
				</MessageFullscreenReader>
			</ShellProvider>,
		);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	test("waits for GPU exit animation to finish before calling onClose", async () => {
		let finishExit: (() => void) | undefined;
		const animateSpy = vi.fn(() => {
			const finished = new Promise<void>((resolve) => {
				finishExit = resolve;
			});
			return { finished, cancel: vi.fn() } as unknown as Animation;
		});
		Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animateSpy });
		const onClose = vi.fn();
		try {
			render(
				<ShellProvider value={{ desktop: false, mode: "mobile", left: null, meOpen: false }}>
					<MessageFullscreenReader open origin={null} label="消息全文" onClose={onClose}>
						<p data-testid="anim-text">动画正文</p>
					</MessageFullscreenReader>
				</ShellProvider>,
			);
			animateSpy.mockClear();

			fireEvent.pointerDown(screen.getByTestId("anim-text"), { isPrimary: true, clientX: 20, clientY: 20 });
			fireEvent.click(screen.getByTestId("anim-text"), { clientX: 20, clientY: 20 });

			expect(animateSpy).toHaveBeenCalledTimes(1);
			expect(onClose).not.toHaveBeenCalled();

			await act(async () => {
				finishExit?.();
			});
			expect(onClose).toHaveBeenCalledTimes(1);
		} finally {
			delete (HTMLElement.prototype as { animate?: unknown }).animate;
		}
	});
});
