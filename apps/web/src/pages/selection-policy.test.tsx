// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Message } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MessageEntry } from "./conversation-message-entry.tsx";

const i18n = createI18n("zh-CN");

const message: Message = {
	id: "m1",
	conversationId: "c1",
	senderId: "bot",
	senderKind: "bot",
	type: "text",
	body: "这段回复会被长按菜单接管。",
	attachments: [],
	replyToId: null,
	createdAt: "2026-12-10T00:00:00Z",
	editedAt: null,
	streaming: false,
	version: 1,
};

const rows = [{ id: "copy" as const, label: "复制", run: vi.fn() }];

function renderEntry(withMenu: boolean, onMenu = vi.fn()) {
	return render(
		<I18nextProvider i18n={i18n}>
			<MessageEntry
				message={message}
				self={false}
				disconnected={false}
				onResend={vi.fn()}
				{...(withMenu ? { getMenuRows: () => rows, onMenu } : {})}
			/>
		</I18nextProvider>,
	);
}

/**
 * A bubble whose long press opens the app menu must not also let iOS start its own text selection or
 * callout, or the two menus fight on the same finger. A bubble with no menu keeps normal selection.
 */
test("a bubble with a menu turns off the native callout, and one without keeps it", () => {
	const { container: withMenu } = renderEntry(true);
	const article = withMenu.querySelector("[data-message-id]");
	expect(article).toHaveAttribute("aria-haspopup", "menu");
	withMenu.remove();
	const { container: without } = renderEntry(false);
	const plain = without.querySelector("[data-message-id]");
	expect(plain).not.toHaveAttribute("aria-haspopup");
});

test("only the visible bubble takes keyboard menu focus", () => {
	const onMenu = vi.fn();
	const { container } = renderEntry(true, onMenu);
	const bubble = container.querySelector<HTMLElement>(".message-bubble");
	if (!bubble) throw new Error("message bubble missing");
	expect(bubble.closest("article")).not.toHaveAttribute("tabindex");
	expect(bubble.tabIndex).toBe(0);
	fireEvent.keyDown(bubble, { key: "ContextMenu" });
	expect(onMenu).toHaveBeenCalledWith(expect.objectContaining({ from: bubble }));
});

test("a right click on a bubble with a menu opens ours and cancels the browser's", () => {
	const onMenu = vi.fn();
	const { container } = renderEntry(true, onMenu);
	const article = container.querySelector("[data-message-id]");
	if (!article) throw new Error("message entry missing");
	const open = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
	article.dispatchEvent(open);
	expect(open.defaultPrevented).toBe(true);
	expect(onMenu).toHaveBeenCalledTimes(1);
	const point = onMenu.mock.calls[0]?.[0] as { from?: unknown; x?: number; y?: number };
	expect(point.from).toBe(article);
});

test("a long press opens the menu before the finger lifts, and a tap does not", () => {
	vi.useFakeTimers();
	try {
		const onMenu = vi.fn();
		const { container } = renderEntry(true, onMenu);
		const article = container.querySelector("[data-message-id]");
		if (!article) throw new Error("message entry missing");
		const bubble = article.querySelector(".message-bubble");
		if (!bubble) throw new Error("message bubble missing");
		fireEvent.pointerDown(article, { pointerId: 2, pointerType: "touch", button: 0, isPrimary: true });
		vi.advanceTimersByTime(500);
		expect(onMenu).not.toHaveBeenCalled();
		fireEvent.pointerDown(bubble, {
			pointerId: 1,
			pointerType: "touch",
			button: 0,
			isPrimary: true,
			clientX: 10,
			clientY: 10,
		});
		vi.advanceTimersByTime(500);
		expect(onMenu).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("menu")).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});
