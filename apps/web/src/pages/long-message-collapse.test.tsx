// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, test } from "vitest";
import { collapsedMaxHeight, LongMessageCollapse } from "./long-message-collapse.tsx";

const originalInnerHeight = window.innerHeight;
const originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");

function mockViewportAndScrollHeight(viewportHeight: number, scrollHeight: number) {
	Object.defineProperty(window, "innerHeight", { configurable: true, value: viewportHeight });
	Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
		configurable: true,
		get() {
			return this.classList.contains("long-message-body") ? scrollHeight : 0;
		},
	});
}

afterEach(() => {
	Object.defineProperty(window, "innerHeight", { configurable: true, value: originalInnerHeight });
	if (originalScrollHeight) {
		Object.defineProperty(HTMLElement.prototype, "scrollHeight", originalScrollHeight);
	} else {
		delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
	}
});

function renderCollapse({
	body = "示例内容".repeat(200),
	self = false,
	streaming = false,
}: {
	body?: string;
	self?: boolean;
	streaming?: boolean;
} = {}) {
	return render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<LongMessageCollapse self={self} streaming={streaming}>
				<p>{body}</p>
			</LongMessageCollapse>
		</I18nextProvider>,
	);
}

describe("LongMessageCollapse", () => {
	test("computes viewport-adaptive max heights for incoming and outgoing bubbles", () => {
		expect(collapsedMaxHeight(844, false)).toBe(422);
		expect(collapsedMaxHeight(1200, false)).toBe(520);
		expect(collapsedMaxHeight(400, false)).toBe(260);
		expect(collapsedMaxHeight(844, true)).toBe(236);
		expect(collapsedMaxHeight(1200, true)).toBe(260);
		expect(collapsedMaxHeight(500, true)).toBe(180);
	});

	test("does not collapse short messages", () => {
		mockViewportAndScrollHeight(800, 300);
		renderCollapse({ body: "短消息" });
		expect(screen.queryByRole("button")).toBeNull();
	});

	test("collapses tall incoming messages with only expand/collapse toggle", () => {
		mockViewportAndScrollHeight(800, 700);
		const { container } = renderCollapse({ body: "长回复内容".repeat(120), self: false });
		const bodyEl = container.querySelector(".long-message-body");
		expect(bodyEl?.getAttribute("data-long-message-collapsed")).toBe("true");

		expect(screen.getAllByRole("button")).toHaveLength(1);
		const toggle = screen.getByRole("button", { name: "展开全文" });
		expect(toggle).toHaveAttribute("aria-expanded", "false");

		fireEvent.click(toggle);
		expect(bodyEl?.getAttribute("data-long-message-collapsed")).toBeNull();
		expect(screen.getAllByRole("button")).toHaveLength(1);
		const collapseBtn = screen.getByRole("button", { name: "收起" });
		expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

		fireEvent.click(collapseBtn);
		expect(bodyEl?.getAttribute("data-long-message-collapsed")).toBe("true");
	});

	test("keeps streaming messages expanded even when tall", () => {
		mockViewportAndScrollHeight(800, 900);
		renderCollapse({ streaming: true });
		expect(screen.queryByRole("button")).toBeNull();
	});

	test("uses the tighter threshold for outgoing user messages", () => {
		// At viewport 800, outgoing max height is 224 (+48 hysteresis = 272); incoming is 400 (+48 = 448).
		mockViewportAndScrollHeight(800, 340);
		const incoming = renderCollapse({ self: false });
		expect(
			incoming.container.querySelector(".long-message-body")?.getAttribute("data-long-message-collapsed"),
		).toBeNull();
		incoming.unmount();

		const outgoing = renderCollapse({ self: true });
		expect(outgoing.container.querySelector(".long-message-body")?.getAttribute("data-long-message-collapsed")).toBe(
			"true",
		);
	});
});
