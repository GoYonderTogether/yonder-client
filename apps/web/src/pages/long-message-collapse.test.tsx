// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryStorage, type Storage } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ConversationExpansions, collapsedMaxHeight, LongMessageCollapse } from "./long-message-collapse.tsx";
import { revealMessageExcerpt } from "./message-jump-target.ts";
import { StaticMessageBubble, TaskBubble } from "./static-message-bubble.tsx";

const originalInnerHeight = window.innerHeight;
const originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
const noop = () => {};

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

function bubble({
	body = "示例内容".repeat(200),
	self = false,
	streaming = false,
	storage = createMemoryStorage(),
	flushQueryCache = noop,
	personId = "owner",
	conversationId = "home",
	messageId = "reply",
}: {
	body?: string;
	self?: boolean;
	streaming?: boolean;
	storage?: Storage;
	flushQueryCache?: () => void;
	personId?: string;
	conversationId?: string;
	messageId?: string;
} = {}) {
	return (
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<ConversationExpansions
				storage={storage}
				flushQueryCache={flushQueryCache}
				personId={personId}
				conversationId={conversationId}
			>
				<div className="message-bubble">
					<LongMessageCollapse key={messageId} messageId={messageId} self={self} streaming={streaming}>
						<p className="message-content">{body}</p>
					</LongMessageCollapse>
				</div>
			</ConversationExpansions>
		</I18nextProvider>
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
		render(bubble({ body: "短消息" }));
		expect(screen.queryByRole("button")).toBeNull();
	});

	test("collapses tall incoming messages with only expand/collapse toggle", () => {
		mockViewportAndScrollHeight(800, 700);
		const { container } = render(bubble({ body: "长回复内容".repeat(120), self: false }));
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

	test("folds a task hand-in and local history without hiding a prompt, file or full-screen text", () => {
		mockViewportAndScrollHeight(800, 900);
		const body = "本次汇总".repeat(200);
		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<TaskBubble id="task-hand-in" header={<h2>确认月份</h2>}>
					<p className="message-content">{body}</p>
				</TaskBubble>
				<TaskBubble>
					<button type="button">打开原件</button>
				</TaskBubble>
				<StaticMessageBubble self id="local" scope="task">
					<p>本地消息</p>
				</StaticMessageBubble>
			</I18nextProvider>,
		);
		expect(screen.getByText("确认月份").closest(".long-message-body")).toBeNull();
		expect(screen.getByText("打开原件").closest(".long-message-body")).toBeNull();
		expect(screen.getByText("本地消息").closest("[data-long-message-collapsed]")).toHaveStyle({ maxHeight: "224px" });
		const report = screen.getByText(body);
		expect(report.closest("[data-long-message-collapsed]")).toHaveStyle({ maxHeight: "400px" });
		const chat = within(screen.getByText("确认月份").parentElement as HTMLElement);
		fireEvent.click(chat.getByRole("button", { name: "展开全文" }));
		expect(report.closest("[data-long-message-collapsed]")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "收起" }));
		const tap = { pointerType: "touch", button: 0, isPrimary: true, pointerId: 1 };
		for (let i = 0; i < 2; i++) {
			fireEvent.pointerDown(report, tap);
			fireEvent.pointerUp(report, tap);
		}
		const reader = screen.getByRole("dialog");
		expect(reader).toHaveTextContent(body);
		expect(reader.querySelector(".long-message-body")).toBeNull();
	});

	test("keeps a nested progress report expanded in the full-screen reader", () => {
		mockViewportAndScrollHeight(800, 900);
		render(<div data-message-fullscreen="mobile">{bubble()}</div>);
		expect(screen.queryByRole("button")).toBeNull();
	});

	test("reserves space while streaming and remembers one ID once when a long reply finishes", () => {
		mockViewportAndScrollHeight(800, 300);
		const storage = createMemoryStorage();
		const read = vi.spyOn(storage, "get");
		const write = vi.spyOn(storage, "set");
		const flushQueryCache = vi.fn();
		const options = { storage, flushQueryCache };
		const view = render(bubble({ ...options, streaming: true, body: "第一段" }));
		expect(screen.queryByRole("button", { hidden: true })).toBeNull();
		mockViewportAndScrollHeight(800, 900);
		view.rerender(bubble({ ...options, streaming: true, body: "第一段和第二段" }));
		expect(screen.queryByRole("button")).toBeNull();
		expect(screen.getByRole("button", { hidden: true })).toBeDisabled();
		expect(write).not.toHaveBeenCalled();
		view.rerender(bubble({ ...options, body: "第一段和第二段" }));
		expect(screen.getByRole("button", { name: "收起" })).toBeEnabled();
		expect(read).toHaveBeenCalledTimes(1);
		expect(write).toHaveBeenCalledExactlyOnceWith(expect.any(String), '["reply"]');
		view.unmount();
		render(bubble(options));
		expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
		expect(write).toHaveBeenCalledTimes(1);
		expect(flushQueryCache).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "收起" }));
		expect(flushQueryCache).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByRole("button", { name: "展开全文" }));
		expect(flushQueryCache).toHaveBeenCalledOnce();
	});

	test("keeps short streams free of controls and skips storage outside the Bot home", () => {
		const storage = createMemoryStorage();
		const write = vi.spyOn(storage, "set");
		mockViewportAndScrollHeight(800, 300);
		const view = render(bubble({ storage, streaming: true }));
		expect(screen.queryByRole("button", { hidden: true })).toBeNull();
		view.rerender(bubble({ storage }));
		expect(screen.queryByRole("button")).toBeNull();
		mockViewportAndScrollHeight(800, 900);
		view.rerender(bubble({ storage, streaming: true, personId: "" }));
		expect(screen.queryByRole("button", { hidden: true })).toBeNull();
		view.rerender(bubble({ storage, personId: "" }));
		fireEvent.click(screen.getByRole("button", { name: "展开全文" }));
		expect(write).not.toHaveBeenCalled();
	});

	test("restores manual choices for each account, chat and message, including sent text", () => {
		mockViewportAndScrollHeight(800, 900);
		const options = { storage: createMemoryStorage(), self: true };
		const view = render(bubble(options));
		fireEvent.click(screen.getByRole("button", { name: "展开全文" }));
		for (const change of [{ messageId: "next" }, { conversationId: "other" }, { personId: "guest" }]) {
			view.rerender(bubble({ ...options, ...change }));
			expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "false");
			view.rerender(bubble(options));
			expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
		}
		fireEvent.click(screen.getByRole("button", { name: "收起" }));
		view.unmount();
		render(bubble(options));
		expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "false");
	});

	test("a quote jump only reveals the excerpt temporarily", () => {
		mockViewportAndScrollHeight(800, 900);
		const options = { storage: createMemoryStorage(), body: "第一段和第二段" };
		const view = render(bubble(options));
		const target = view.container.querySelector<HTMLElement>(".message-bubble");
		if (!target) throw new Error("missing bubble");
		act(() => {
			revealMessageExcerpt(target, "第二段");
		});
		expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
		view.unmount();
		render(bubble(options));
		expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "false");
	});

	test("a damaged record or blocked writes still allow in-memory changes across windowed mounts", () => {
		mockViewportAndScrollHeight(800, 900);
		const storage = { ...createMemoryStorage(), get: () => "{", set: () => {} };
		const view = render(bubble({ storage }));
		fireEvent.click(screen.getByRole("button", { name: "展开全文" }));
		view.rerender(bubble({ storage, messageId: "other" }));
		view.rerender(bubble({ storage }));
		expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
	});

	test("uses the tighter threshold for outgoing user messages", () => {
		// At viewport 800, outgoing max height is 224 (+48 hysteresis = 272); incoming is 400 (+48 = 448).
		mockViewportAndScrollHeight(800, 340);
		const incoming = render(bubble({ self: false }));
		expect(
			incoming.container.querySelector(".long-message-body")?.getAttribute("data-long-message-collapsed"),
		).toBeNull();
		incoming.unmount();

		const outgoing = render(bubble({ self: true }));
		expect(outgoing.container.querySelector(".long-message-body")?.getAttribute("data-long-message-collapsed")).toBe(
			"true",
		);
	});
});
