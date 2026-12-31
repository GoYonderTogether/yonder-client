// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Message } from "@yonder/protocol";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useMessageScroll } from "./use-message-scroll.ts";

let resize: (() => void) | undefined;

beforeEach(() => {
	resize = undefined;
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe = vi.fn();
			disconnect = vi.fn();
			constructor(callback: () => void) {
				resize = callback;
			}
		},
	);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const me = "person-me";
const peer = "person-peer";
const theirs = (id: string): Message => ({
	id,
	body: id,
	senderId: peer,
	senderKind: "bot",
	conversationId: "a",
	type: "text",
	attachments: [],
	createdAt: id,
	replyToId: null,
	editedAt: null,
	streaming: false,
	version: 1,
});
const mine = (id: string): Message => ({ ...theirs(id), senderId: me, senderKind: "person" });

function Harness({
	children,
	conversationId = "a",
	items,
	offset,
	dockHeight,
	selfId = me,
	loadEarlier,
	hasLeadingContent = false,
	endTolerance,
	selecting = false,
}: {
	children?: ReactNode;
	conversationId?: string;
	items: Message[];
	offset?: (id: string) => number;
	dockHeight?: () => number;
	selfId?: string;
	loadEarlier?: () => void;
	hasLeadingContent?: boolean;
	endTolerance?: number;
	selecting?: boolean;
}) {
	const { bottom, showLatest, newCount, firstNewId, atLatest, jumpToLatest } = useMessageScroll(
		conversationId,
		items,
		loadEarlier,
		selfId,
		hasLeadingContent,
		endTolerance,
		selecting,
	);
	return (
		<main>
			<div className="overflow-y-auto" data-testid="scroll" data-at-latest={atLatest} data-first-new={firstNewId}>
				{children}
				{offset &&
					items.map(({ id }) => (
						<div
							key={id}
							data-message-id={id}
							ref={(node) => {
								if (node)
									node.getBoundingClientRect = () =>
										new DOMRect(0, offset(id) - (node.parentElement?.scrollTop ?? 0), 100, 40);
							}}
						/>
					))}
				<div ref={bottom} />
				{showLatest ? (
					<button type="button" onClick={jumpToLatest}>
						{newCount > 0 ? `${newCount} new` : "Latest"}
					</button>
				) : null}
			</div>
			{dockHeight ? (
				<div
					data-native-composer
					ref={(node) => {
						if (node) node.getBoundingClientRect = () => new DOMRect(0, 0, 0, dockHeight());
					}}
				/>
			) : null}
		</main>
	);
}

function scrollBox(scroll: HTMLElement, initialHeight = 1000) {
	let height = initialHeight;
	let viewportHeight = 200;
	let top = 0;
	const retained = () => parseFloat(scroll.style.getPropertyValue("--message-scroll-retained-space")) || 0;
	const max = () => Math.max(0, height + retained() - viewportHeight);
	Object.defineProperties(scroll, {
		scrollHeight: { get: () => height + retained() },
		clientHeight: { get: () => viewportHeight },
		scrollTop: {
			get: () => (top = Math.min(top, max())),
			set: (value: number) => {
				top = Math.max(0, Math.min(value, max()));
			},
		},
	});
	return {
		get top() {
			return scroll.scrollTop;
		},
		set top(value: number) {
			top = value;
		},
		get height() {
			return height;
		},
		set height(value: number) {
			height = value;
		},
		set viewportHeight(value: number) {
			viewportHeight = value;
		},
	};
}

function animatedChat() {
	vi.useFakeTimers({ toFake: ["performance", "requestAnimationFrame", "cancelAnimationFrame"] });
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	scroll.style.setProperty("--duration-base", ".2s");
	scroll.style.setProperty("--duration-slow", "300ms");
	const box = scrollBox(scroll);
	Object.defineProperty(scroll, "offsetHeight", { get: () => box.height });
	view.rerender(<Harness items={[theirs("1")]} />);
	act(() => resize?.());
	const advance = (time: number) =>
		act(() => {
			vi.advanceTimersByTime(time);
		});
	return { scroll, box, view, advance };
}

test("incoming motion keeps its deadline through stream and image growth and never acknowledges early", () => {
	const { view, box, scroll, advance } = animatedChat();
	expect(box.top).toBe(800);
	expect(scroll.dataset.atLatest).toBe("true");
	const streamed = { ...theirs("2"), streaming: true };
	box.height += 80;
	view.rerender(<Harness items={[theirs("1"), streamed]} />);
	expect(scroll.dataset.atLatest).toBe("false");
	expect(box.top).toBe(800);
	advance(96);
	expect(box.top).toBeGreaterThan(800);
	expect(box.top).toBeLessThan(880);
	expect(scroll.dataset.atLatest).toBe("false");
	fireEvent.scroll(scroll);
	box.height += 60;
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} />);
	box.height += 60;
	act(() => resize?.());
	expect(box.top).toBeLessThan(880);
	advance(112);
	expect(box.top).toBe(1000);
	expect(scroll.dataset.atLatest).toBe("true");
	expect(screen.queryByRole("button")).toBeNull();
});

test.each(["touch", "pointer", "wheel", "key", "quote", "selection"])(
	"%s stops a return immediately, keeping unseen rows until they come into view",
	(gesture) => {
		const { view, box, scroll, advance } = animatedChat();
		box.top = 100;
		fireEvent.scroll(scroll);
		box.height += 100;
		const items = [theirs("1"), theirs("2")];
		view.rerender(<Harness items={items} offset={() => 1040} />);
		fireEvent.click(screen.getByRole("button", { name: "1 new" }));
		advance(64);
		expect(box.top).toBeGreaterThan(100);
		expect(box.top).toBeLessThan(900);
		expect(scroll.dataset.firstNew).toBe("2");
		if (gesture === "touch") fireEvent.touchStart(scroll);
		if (gesture === "pointer") fireEvent.pointerDown(scroll);
		if (gesture === "wheel") fireEvent.wheel(scroll, { deltaY: -15 });
		if (gesture === "key") fireEvent.keyDown(document.body, { key: "PageUp" });
		if (gesture === "selection") view.rerender(<Harness items={items} selecting />);
		if (gesture === "quote") {
			const messageTarget = scroll.querySelector('[data-message-id="1"]');
			box.top = 200;
			fireEvent(scroll, new CustomEvent("scroll", { detail: { messageTarget } }));
		}
		const held = box.top;
		fireEvent.scroll(scroll);
		box.height += 80;
		act(() => resize?.());
		view.rerender(<Harness items={[...items, { ...theirs("3"), streaming: true }]} />);
		advance(400);
		expect(box.top).toBe(held);
		expect(scroll.dataset.firstNew).toBe("2");
		expect(scroll.dataset.atLatest).toBe("false");
	},
);

test("a tap at the end resumes following, while interrupting a short incoming motion keeps the reader in place", () => {
	const { view, box, scroll, advance } = animatedChat();
	fireEvent.pointerDown(scroll);
	fireEvent.pointerUp(scroll);
	box.height += 80;
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} />);
	advance(96);
	const held = box.top;
	expect(held).toBeGreaterThan(832);
	expect(held).toBeLessThan(880);
	fireEvent.touchStart(scroll);
	fireEvent.touchEnd(scroll);
	expect(scroll.dataset.firstNew).toBe("2");
	box.height += 40;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3")]} />);
	advance(400);
	expect(box.top).toBe(held);
	expect(screen.getByRole("button", { name: "2 new" })).toBeTruthy();
	box.height += 100;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3"), mine("temp_reply")]} />);
	expect(box.top).toBe(1020);
	expect(scroll.dataset.atLatest).toBe("true");
});

test("crossing part of the unread range updates the first unseen id without recounting it on the way back", () => {
	vi.stubGlobal("CSS", { escape: (id: string) => id });
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	const offset = (id: string) => Number(id) * 100;
	view.rerender(<Harness items={[theirs("9")]} offset={offset} />);
	box.top = 200;
	fireEvent.scroll(scroll);
	box.height = 1300;
	const items = ["9", "10", "11", "12"].map(theirs);
	view.rerender(<Harness items={items} offset={offset} />);
	expect(scroll.dataset.firstNew).toBe("10");
	box.top = 950;
	fireEvent.scroll(scroll);
	expect(scroll.dataset.firstNew).toBe("12");
	expect(screen.getByRole("button", { name: "1 new" })).toBeTruthy();
	box.top = 200;
	fireEvent.scroll(scroll);
	view.rerender(<Harness items={items.map(({ id }) => theirs(id))} offset={offset} />);
	expect(scroll.dataset.firstNew).toBe("12");
	box.top = 1100;
	fireEvent.scroll(scroll);
	expect(scroll.dataset.firstNew).toBeUndefined();
});

test("follows only at the bottom, interrupts immediately, and resets per conversation", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("1")]} />);
	expect(box.top).toBe(800);
	box.top = 798;
	fireEvent.scroll(scroll);
	box.height = 1040;
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} />);
	expect(box.top).toBe(840);
	// 50px above the end is past the 48px stick band: the reader chose this position.
	box.top = 790;
	fireEvent.scroll(scroll);
	box.height = 1100;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3")]} />);
	expect(box.top).toBe(790);
	box.top = 779;
	fireEvent.scroll(scroll);
	fireEvent.click(screen.getByRole("button"));
	expect(box.top).toBe(900);
	fireEvent.wheel(scroll, { deltaY: -1 });
	box.height = 1120;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3"), theirs("4")]} />);
	expect(box.top).toBe(900);
	box.top = 500;
	fireEvent.scroll(scroll);
	view.rerender(<Harness conversationId="b" items={[theirs("b1")]} />);
	expect(box.top).toBe(920);
	expect(screen.queryByRole("button")).toBeNull();
});

test("prepending history preserves the message under the reader's eyes", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("2"), theirs("3")]} />);
	box.top = 300;
	fireEvent.scroll(scroll);
	box.height = 1400;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3")]} />);
	expect(box.top).toBe(700);
});

test("preserves the reading position if an older page and a live reply render together", () => {
	vi.stubGlobal("CSS", { escape: (id: string) => id });
	let firstOffset = 12;
	const offset = () => firstOffset;
	const view = render(<Harness items={[]} offset={offset} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("2"), theirs("3")]} offset={offset} />);
	box.top = 300;
	fireEvent.scroll(scroll);
	firstOffset += 400;
	box.height += 500;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3"), theirs("4")]} offset={offset} />);
	expect(box.top).toBe(700);
});

test("changing the draft preserves the reading position even if the browser clamps before resize", () => {
	let dockSize = 0;
	const dockHeight = () => dockSize;
	const view = render(<Harness items={[]} dockHeight={dockHeight} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("1")]} dockHeight={dockHeight} />);
	act(() => resize?.());
	expect(box.top).toBe(800);
	dockSize = 108;
	box.viewportHeight = 92;
	fireEvent.scroll(scroll);
	act(() => resize?.());
	expect(box.top).toBe(800);
	expect(screen.getByRole("button", { name: "Latest" })).toBeTruthy();
	fireEvent.wheel(scroll, { deltaY: -1 });
	box.top = 848;
	fireEvent.scroll(scroll);
	dockSize = 0;
	box.viewportHeight = 200;
	expect(box.top).toBe(800);
	fireEvent.scroll(scroll);
	act(() => resize?.());
	expect(box.top).toBe(848);
	fireEvent.scroll(scroll);
	box.height = 1060;
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} dockHeight={dockHeight} />);
	expect(box.top).toBe(848);
	fireEvent.click(screen.getByRole("button", { name: "1 new" }));
	expect(box.top).toBe(860);
});

test("the reader's own message always reaches the end, from anywhere in the history", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} />);
	box.top = 0;
	fireEvent.scroll(scroll);
	fireEvent.wheel(scroll, { deltaY: -300 });
	// Reading history well above the end, with the return button already up.
	view.rerender(<Harness items={[theirs("0"), theirs("1"), theirs("2")]} />);
	expect(box.top).toBe(0);
	box.height = 1200;
	view.rerender(<Harness items={[theirs("0"), theirs("1"), theirs("2"), mine("temp_self")]} />);
	expect(box.top).toBe(1000);
	expect(screen.queryByRole("button")).toBeNull();
});

test("the server replacing an optimistic message does not count as another send", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("1")]} />);
	box.top = 200;
	fireEvent.scroll(scroll);
	box.height = 1200;
	view.rerender(<Harness items={[theirs("1"), mine("temp_nonce")]} />);
	expect(box.top).toBe(1000);
	box.top = 200;
	fireEvent.scroll(scroll);
	box.height = 1300;
	view.rerender(<Harness items={[theirs("1"), mine("sent-9")]} />);
	expect(box.top).toBe(200);
});

test("someone else's message while away keeps the position and counts the new ones", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} />);
	box.top = 500;
	fireEvent.scroll(scroll);
	fireEvent.wheel(scroll, { deltaY: -300 });
	box.height = 1040;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3")]} />);
	expect(box.top).toBe(500);
	expect(screen.getByRole("button", { name: "1 new" })).toBeTruthy();
	box.height = 1080;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3"), theirs("4")]} />);
	expect(screen.getByRole("button", { name: "2 new" })).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "2 new" }));
	expect(box.top).toBe(880);
	expect(screen.queryByRole("button")).toBeNull();
});

test("coming back to the end by hand clears the count", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} />);
	box.top = 500;
	fireEvent.scroll(scroll);
	box.height = 1040;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3")]} />);
	box.top = 840;
	fireEvent.scroll(scroll);
	expect(screen.queryByRole("button")).toBeNull();
});

test("a stream that keeps growing is followed while at the end but not after scrolling up", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} />);
	expect(box.top).toBe(800);
	box.height = 1300;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3")]} />);
	expect(box.top).toBe(1100);
	box.height = 1500;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3"), theirs("4")]} />);
	expect(box.top).toBe(1300);
	// The reader scrolls up while the reply is still arriving.
	fireEvent.wheel(scroll, { deltaY: -200 });
	box.top = 600;
	fireEvent.scroll(scroll);
	box.height = 1700;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3"), theirs("4"), theirs("5")]} />);
	expect(box.top).toBe(600);
	// Back at the end by hand, the rest of the stream is followed again.
	box.top = 1500;
	fireEvent.scroll(scroll);
	box.height = 1800;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3"), theirs("4"), theirs("5"), theirs("6")]} />);
	expect(box.top).toBe(1600);
});

test("a late image that grows the list inside the 48px band keeps following", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} />);
	// An image finished loading and pushed the end down 30px without any scroll event.
	box.top = 770;
	fireEvent.scroll(scroll);
	box.height = 1070;
	view.rerender(<Harness items={[theirs("1"), theirs("2"), theirs("3")]} />);
	expect(box.top).toBe(870);
});

test("Enter on a chat button keeps the reading position when the message grows", () => {
	const controls = (
		<>
			<input aria-label="Draft" />
			<button type="button">Expand</button>
		</>
	);
	const view = render(<Harness items={[]}>{controls}</Harness>);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	Object.defineProperty(scroll, "offsetHeight", { get: () => box.height });
	view.rerender(<Harness items={[theirs("1")]}>{controls}</Harness>);
	act(() => resize?.());
	const draft = screen.getByRole("textbox", { name: "Draft" });
	draft.focus();
	fireEvent.keyDown(draft, { key: "Enter" });
	box.height = 1040;
	act(() => resize?.());
	expect(box.top).toBe(840);

	const expand = screen.getByRole("button", { name: "Expand" });
	expand.focus();
	fireEvent.keyDown(expand, { key: "Enter" });
	box.height = 1600;
	act(() => resize?.());
	expect(box.top).toBe(840);
});

test("a width clamp before ResizeObserver never turns reading history into following the end", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	let width = 400;
	let offset = 550;
	Object.defineProperty(scroll, "offsetWidth", { get: () => width });
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} offset={(id) => (id === "1" ? 200 : offset)} />);
	act(() => resize?.());
	box.top = 500;
	fireEvent.scroll(scroll);
	width = 800;
	offset = 320;
	box.height = 600;
	fireEvent.scroll(scroll);
	act(() => resize?.());
	expect(box.top).toBe(270);
	width = 400;
	offset = 550;
	box.height = 1000;
	act(() => resize?.());
	expect(box.top).toBe(500);
});

test("staying at the top without growth does not drain history, leaving and returning loads again", () => {
	const load = vi.fn();
	const items = [theirs("a")];
	const ui = render(<Harness items={items} loadEarlier={load} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	box.top = 800;
	fireEvent.scroll(scroll);
	box.top = 0;
	for (let i = 0; i < 60; i++) fireEvent.scroll(scroll);
	for (let i = 0; i < 5; i++) {
		ui.rerender(<Harness items={items} />);
		ui.rerender(<Harness items={[...items]} loadEarlier={load} />);
	}
	expect(load).toHaveBeenCalledTimes(1);
	box.top = 80;
	fireEvent.scroll(scroll);
	box.top = 0;
	fireEvent.scroll(scroll);
	expect(load).toHaveBeenCalledTimes(2);
});

test("short pages keep filling as visible content grows, and reset for a different chat", () => {
	const load = vi.fn();
	const items = [theirs("a")];
	const ui = render(<Harness items={items} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll, 80);
	ui.rerender(<Harness items={items} loadEarlier={load} />);
	ui.rerender(<Harness items={items} />);
	box.height = 140;
	ui.rerender(<Harness items={[theirs("b"), ...items]} loadEarlier={load} />);
	expect(load).toHaveBeenCalledTimes(2);
	ui.rerender(<Harness conversationId="b" items={items} loadEarlier={load} />);
	expect(load).toHaveBeenCalledTimes(3);
});

test("a stalled short page accepts another explicit upward wheel burst or pull", () => {
	const load = vi.fn();
	const items = [theirs("a")];
	const ui = render(<Harness items={items} />);
	const scroll = screen.getByTestId("scroll");
	scrollBox(scroll, 200);
	ui.rerender(<Harness items={items} loadEarlier={load} />);
	ui.rerender(<Harness items={items} />);
	ui.rerender(<Harness items={items} loadEarlier={load} />);
	expect(load).toHaveBeenCalledTimes(1);
	for (let i = 0; i < 5; i++) fireEvent.wheel(scroll, { deltaY: -20 });
	expect(load).toHaveBeenCalledTimes(2);
	fireEvent.touchStart(scroll, { touches: [{ clientY: 40 }] });
	fireEvent.touchMove(scroll, { touches: [{ clientY: 20 }] });
	expect(load).toHaveBeenCalledTimes(2);
	fireEvent.touchMove(scroll, { touches: [{ clientY: 60 }] });
	fireEvent.touchMove(scroll, { touches: [{ clientY: 80 }] });
	expect(load).toHaveBeenCalledTimes(3);
});

test("leading content without messages starts at the bottom, follows growth, and stops on user scroll", () => {
	const ui = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll, 800);
	ui.rerender(<Harness items={[]} hasLeadingContent />);
	expect(box.top).toBe(600);
	box.height = 1000;
	act(() => resize?.());
	expect(box.top).toBe(800);
	fireEvent.wheel(scroll, { deltaY: -40 });
	box.top = 400;
	fireEvent.scroll(scroll);
	box.height = 1200;
	act(() => resize?.());
	expect(box.top).toBe(400);
});

test("view original beats end-follow when history arrives while the side panel is closing", () => {
	const view = render(<Harness items={[]} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll);
	let width = 400;
	let offset = 550;
	Object.defineProperty(scroll, "offsetWidth", { get: () => width });
	view.rerender(<Harness items={[theirs("1"), theirs("2")]} offset={(id) => (id === "1" ? 200 : offset)} />);
	act(() => resize?.());
	expect(box.top).toBe(800);
	width = 500;
	box.top = 450;
	const messageTarget = scroll.querySelector('[data-message-id="2"]');
	fireEvent(scroll, new CustomEvent("scroll", { detail: { messageTarget } }));
	act(() => resize?.());
	expect(box.top).toBe(450);
	width = 800;
	offset = 400;
	act(() => resize?.());
	expect(box.top).toBe(300);
});

test("a focused view follows late header sizing and respects a short manual scroll", () => {
	const view = render(<Harness items={[]} endTolerance={1} />);
	const scroll = screen.getByTestId("scroll");
	const box = scrollBox(scroll, 611);
	box.viewportHeight = 611;
	view.rerender(<Harness items={[theirs("1")]} endTolerance={1} />);
	act(() => resize?.());
	box.viewportHeight = 589;
	act(() => resize?.());
	expect(box.top).toBe(22);
	box.top = 0;
	fireEvent.scroll(scroll);
	box.viewportHeight = 439;
	act(() => resize?.());
	expect(box.top).toBe(0);
	box.top = 172;
	fireEvent.scroll(scroll);
	box.viewportHeight = 359;
	act(() => resize?.());
	expect(box.top).toBe(252);
});
