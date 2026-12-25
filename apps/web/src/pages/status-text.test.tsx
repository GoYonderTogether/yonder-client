// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { StatusText } from "./status-text.tsx";

test("renders initial text without blur transition and dissolves on change", () => {
	vi.useFakeTimers();
	try {
		const { container, rerender } = render(<StatusText text="正在读取相册" textClassName="truncate" />);
		const root = container.querySelector(".status-text");
		expect(root).not.toHaveAttribute("data-prev");
		expect(root?.querySelector(".status-text-in")).toBeNull();
		expect(screen.getByText("正在读取相册")).toBeInTheDocument();

		rerender(<StatusText text="正在核对日历" textClassName="truncate" />);
		expect(root).toHaveAttribute("data-prev", "正在读取相册");
		expect(root?.querySelector(".status-text-in")).toHaveTextContent("正在核对日历");
		// Single DOM text node: previous label lives only in data-prev for CSS ::before.
		expect(root).toHaveTextContent(/^正在核对日历$/);

		act(() => {
			vi.advanceTimersByTime(640);
		});
		expect(root).not.toHaveAttribute("data-prev");
	} finally {
		vi.useRealTimers();
	}
});

test("replaces exiting label cleanly on rapid updates", () => {
	vi.useFakeTimers();
	try {
		const { container, rerender } = render(<StatusText text="第一步" />);
		const root = container.querySelector(".status-text");

		rerender(<StatusText text="第二步" />);
		expect(root).toHaveAttribute("data-prev", "第一步");

		act(() => {
			vi.advanceTimersByTime(140);
		});
		rerender(<StatusText text="第三步" />);
		expect(root).toHaveAttribute("data-prev", "第二步");
		expect(root).toHaveTextContent(/^第三步$/);

		act(() => {
			vi.advanceTimersByTime(500);
		});
		// Old timer was cancelled, so exit layer stays until the latest transition completes.
		expect(root).toHaveAttribute("data-prev", "第二步");

		act(() => {
			vi.advanceTimersByTime(140);
		});
		expect(root).not.toHaveAttribute("data-prev");
	} finally {
		vi.useRealTimers();
	}
});
