// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { botBubblePath, botFacePaths } from "@yonder/chat-model";
import { afterEach, expect, test, vi } from "vitest";
import { type BotAction, BotMotion } from "./bot-motion.tsx";

test("the same pair of brand eyes keeps its tilt through interruptions and returns to idle", () => {
	const view = render(<BotMotion action="idle" />);
	expect(view.container.querySelector("[data-bot-shell]")).toHaveAttribute("d", botBubblePath);
	const face = view.container.querySelector("[data-bot-face]");
	const actions: BotAction[] = ["typing", "working", "waiting", "listening", "working", "done", "idle"];
	const { left, right } = botFacePaths(1);
	for (const action of actions) {
		view.rerender(<BotMotion action={action} />);
		expect(view.container.querySelector("[data-bot-face]")).toBe(face);
		expect(face).toHaveAttribute("transform", "rotate(12 32 32)");
		expect(Array.from(face?.querySelectorAll("path") ?? [], (path) => path.getAttribute("d"))).toEqual([left, right]);
		const avatar = view.container.querySelector("[data-avatar-fallback]");
		expect(avatar).toHaveAttribute("data-bot-action", action);
		expect(avatar).toHaveAttribute("data-bot-presence", action === "idle" || action === "done" ? "idle" : "working");
	}
});

afterEach(() => vi.unstubAllGlobals());

test("the bubble turns with both eyes and the status glyph, then settles between glances", () => {
	let frame: FrameRequestCallback | undefined;
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frame = callback;
		return 99;
	});
	vi.stubGlobal("matchMedia", undefined);
	const view = render(<BotMotion action="idle" />);
	const head = view.container.querySelector("[data-bot-head]");
	for (const child of ["[data-bot-shell]", "[data-bot-face]", "[data-symbol]"]) {
		expect(head).toContainElement(view.container.querySelector(child));
	}
	const angle = () => Number(head?.getAttribute("transform")?.match(/rotate\(([-.\d]+)/)?.[1]);
	let now = performance.now();
	const advance = (frames: number) => {
		for (let i = 0; i < frames; i++) {
			now += 16;
			frame?.(now);
		}
	};
	const svg = view.container.querySelector("svg");
	if (!svg) throw new Error("Missing portrait");
	vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(280, 20, 40, 40));
	const gaze = view.container.querySelector("[data-gaze]");
	const offset = () => Number(gaze?.getAttribute("transform")?.match(/translate\(([-.\d]+)/)?.[1]);
	window.dispatchEvent(new MouseEvent("pointerdown", { clientX: 10, clientY: 40 }));
	advance(4);
	expect(offset()).toBeLessThan(-2);
	expect(Math.abs(angle())).toBeLessThan(2.5);
	advance(30);
	expect(offset()).toBeGreaterThan(-9);
	expect(angle()).toBeLessThan(-4);
	advance(125);
	expect(Math.abs(angle())).toBeLessThan(0.1);
	view.rerender(<BotMotion action="listening" />);
	advance(1);
	expect(Math.abs(angle())).toBeLessThan(1);
	advance(42);
	expect(angle()).toBeGreaterThan(11);
	expect(angle()).toBeLessThan(16);
	view.rerender(<BotMotion action="working" />);
	advance(140);
	expect(angle()).toBeLessThan(-5);
	view.rerender(<BotMotion action="typing" />);
	advance(25);
	expect(angle()).toBeGreaterThan(2);
	view.rerender(<BotMotion action="done" />);
	advance(15);
	expect(Number(head?.getAttribute("transform")?.split(" ")[1]?.split(")")[0])).toBeGreaterThan(0.3);
	advance(100);
	expect(Math.abs(angle())).toBeLessThan(0.1);
	view.unmount();
});

test("a fast interruption preserves gaze and fades the outgoing outline in place", () => {
	let frame: FrameRequestCallback | undefined;
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frame = callback;
		return 99;
	});
	const cancel = vi.fn();
	vi.stubGlobal("cancelAnimationFrame", cancel);
	vi.stubGlobal("matchMedia", undefined);
	const view = render(<BotMotion action="search" />);
	const mark = view.container.querySelector("[data-symbol]");
	const gaze = view.container.querySelector("[data-gaze]");
	const visible = () =>
		Array.from(view.container.querySelectorAll('[data-glyph][display="inline"]'), (el) =>
			el.getAttribute("data-glyph"),
		);
	const now = performance.now();
	frame?.(now + 16);
	const start = gaze?.getAttribute("transform");
	const shape = mark?.getAttribute("transform");
	view.rerender(<BotMotion action="parallel" />);
	frame?.(now + 16);
	expect(gaze).toHaveAttribute("transform", start);
	frame?.(now + 32);
	expect(mark).toHaveAttribute("transform", shape);
	expect(visible()).toEqual(["search"]);
	expect(Number(mark?.getAttribute("opacity"))).toBeLessThan(1);
	view.rerender(<BotMotion action="done" />);
	for (let i = 3; i < 22; i++) frame?.(now + i * 16);
	expect(visible()).toEqual(["done"]);
	expect(mark).toHaveAttribute("opacity", "1");
	view.unmount();
	expect(cancel).toHaveBeenCalledWith(99);
});

test("reduced motion keeps each symbol legible without an animation loop", () => {
	const raf = vi.fn();
	vi.stubGlobal("requestAnimationFrame", raf);
	vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
	const view = render(<BotMotion action="idle" />);
	const actions: BotAction[] = [
		"listening",
		"working",
		"typing",
		"waiting",
		"search",
		"organize",
		"parallel",
		"memory",
		"schedule",
		"confirm",
		"paused",
		"failed",
		"done",
	];
	for (const action of actions) {
		view.rerender(<BotMotion action={action} />);
		expect(view.container.querySelector("[data-bot-head]")).toHaveAttribute(
			"transform",
			"translate(0 0) rotate(0 32 32)",
		);
		expect(view.container.querySelector('[data-glyph][display="inline"]')).toHaveAttribute("data-glyph", action);
		expect(view.container.querySelector("[data-symbol]")).toHaveAttribute("opacity", "1");
	}
	expect(raf).not.toHaveBeenCalled();
	view.unmount();
});

test("typing gets a glance, scrolling leaves the face still and going off screen stops the timer", () => {
	vi.useFakeTimers();
	try {
		let intersect: (visible: boolean) => void = () => {};
		const disconnect = vi.fn();
		vi.stubGlobal(
			"IntersectionObserver",
			class {
				constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
					intersect = (visible) => callback([{ isIntersecting: visible }]);
				}
				observe() {}
				disconnect = disconnect;
			},
		);
		vi.stubGlobal("matchMedia", undefined);
		const view = render(
			<>
				<BotMotion action="idle" />
				<textarea />
			</>,
		);
		const gaze = view.container.querySelector("[data-gaze]");
		const input = view.getByRole("textbox");
		vi.spyOn(input, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 600, 380, 40));
		const svg = view.container.querySelector("svg");
		if (!svg) throw new Error("Missing portrait");
		const bounds = vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(170, 20, 40, 40));
		intersect(true);
		expect(vi.getTimerCount()).toBe(1);
		input.dispatchEvent(new Event("input"));
		vi.advanceTimersByTime(400);
		expect(gaze?.getAttribute("transform")).toMatch(/^translate\(0 [67]/);
		vi.advanceTimersByTime(2600);
		expect(gaze).toHaveAttribute("transform", "translate(0 0)");
		expect(vi.getTimerCount()).toBe(1);
		input.dispatchEvent(new Event("scroll"));
		vi.advanceTimersByTime(100);
		input.dispatchEvent(new Event("scroll"));
		vi.advanceTimersByTime(120);
		expect(bounds).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(400);
		expect(gaze).toHaveAttribute("transform", "translate(0 0)");
		expect(bounds).toHaveBeenCalledTimes(1);
		intersect(false);
		input.dispatchEvent(new Event("input"));
		expect(vi.getTimerCount()).toBe(0);
		view.unmount();
		expect(disconnect).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
});

test("idle glances, blinks, comes to rest and yields to a tap mid-gesture", () => {
	const random = vi.spyOn(Math, "random").mockReturnValue(0.01);
	vi.useFakeTimers();
	try {
		vi.stubGlobal("matchMedia", undefined);
		const view = render(<BotMotion action="idle" />);
		const head = view.container.querySelector("[data-bot-head]");
		const lids = view.container.querySelector("[data-blink]");
		const gaze = view.container.querySelector("[data-gaze]");
		const angle = () => Number(head?.getAttribute("transform")?.match(/rotate\(([-.\d]+)/)?.[1]);
		vi.advanceTimersByTime(1000);
		expect(angle()).toBe(0);
		vi.advanceTimersByTime(700);
		expect(angle()).toBeGreaterThan(6);
		vi.advanceTimersByTime(230);
		expect(lids?.getAttribute("transform")).toMatch(/scale\(1 0\.[12]/);
		vi.advanceTimersByTime(1400);
		expect(angle()).toBe(0);
		expect(gaze).toHaveAttribute("transform", "translate(0 0)");
		const frame = vi.spyOn(window, "requestAnimationFrame");
		vi.advanceTimersByTime(3500);
		expect(frame).not.toHaveBeenCalled();
		frame.mockRestore();
		view.unmount();

		const fresh = render(<BotMotion action="idle" />);
		const svg = fresh.container.querySelector("svg");
		if (!svg) throw new Error("Missing portrait");
		vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(280, 20, 40, 40));
		vi.advanceTimersByTime(1600);
		window.dispatchEvent(new MouseEvent("pointerdown", { clientX: 20, clientY: 40 }));
		vi.advanceTimersByTime(350);
		expect(svg.querySelector("[data-gaze]")?.getAttribute("transform")).toMatch(/^translate\(-[78]/);
		expect(svg.querySelector("[data-blink]")?.getAttribute("transform")).toContain("scale(1 1.");
		fresh.unmount();
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		random.mockRestore();
		vi.useRealTimers();
	}
});

test.each(["done", "failed", "paused"] as const)("%s settles once without replaying", (action) => {
	vi.useFakeTimers();
	try {
		vi.stubGlobal("matchMedia", undefined);
		const view = render(<BotMotion action={action} />);
		vi.advanceTimersByTime(250);
		const head = view.container.querySelector("[data-bot-head]");
		const pose = head?.getAttribute("transform");
		vi.advanceTimersByTime(2100);
		expect(head?.getAttribute("transform")).not.toBe(pose);
		expect(vi.getTimerCount()).toBe(0);
		expect(view.container.querySelector('[data-glyph][display="inline"]')).toHaveAttribute("data-glyph", action);
		view.rerender(<BotMotion action="working" />);
		vi.advanceTimersByTime(400);
		expect(view.container.querySelector('[data-glyph][display="inline"]')).toHaveAttribute("data-glyph", "working");
		view.unmount();
	} finally {
		vi.useRealTimers();
	}
});

test("each tool sits on the corresponding side of the face, even in the static pose", () => {
	vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
	const view = render(<BotMotion action="idle" />);
	const symbol = view.container.querySelector("[data-symbol]");
	const position = (action: BotAction) => {
		view.rerender(<BotMotion action={action} />);
		const point = symbol?.getAttribute("transform")?.match(/translate\(([-.\d]+) ([-.\d]+)/);
		return { x: Number(point?.[1]), y: Number(point?.[2]) };
	};
	for (const state of ["listening", "failed", "paused"] as const) {
		const point = position(state);
		expect(point.x).toBeGreaterThan(51);
		expect(Math.abs(point.y - 32)).toBeLessThan(7);
	}
	for (const state of ["waiting", "search"] as const) {
		const point = position(state);
		expect(point.x).toBeLessThan(14);
		expect(Math.abs(point.y - 32)).toBeLessThan(9);
	}
	for (const state of ["working", "parallel", "confirm", "done"] as const) {
		expect(position(state).y).toBeLessThan(18);
	}
	for (const state of ["memory", "schedule", "organize"] as const) {
		const point = position(state);
		expect(point.x).toBeLessThan(32);
		expect(point.y).toBeGreaterThan(47);
	}
	const pen = position("typing");
	expect(pen.x).toBeGreaterThan(34);
	expect(pen.y).toBeGreaterThan(50);
	view.unmount();
});

test("the pen writes along the lower edge and the eyes follow it across the line and back", () => {
	vi.useFakeTimers();
	try {
		vi.stubGlobal("matchMedia", undefined);
		const view = render(<BotMotion action="typing" />);
		const position = (selector: string) => {
			const point = view.container
				.querySelector(selector)
				?.getAttribute("transform")
				?.match(/translate\(([-.\d]+) ([-.\d]+)/);
			return { x: Number(point?.[1]), y: Number(point?.[2]) };
		};
		const pen = () => position("[data-symbol]");
		const eyes = () => position("[data-gaze]");
		const start = pen();
		const gaze = eyes();
		vi.advanceTimersByTime(1100);
		expect(pen().x - start.x).toBeGreaterThan(7);
		expect(eyes().x - gaze.x).toBeGreaterThan(5);
		expect(eyes().y).toBeGreaterThan(2);
		vi.advanceTimersByTime(230);
		expect(pen().y).toBeLessThan(start.y - 1);
		vi.advanceTimersByTime(300);
		expect(pen().x).toBeCloseTo(start.x, 1);
		expect(eyes().x).toBeLessThan(-2);
		expect(eyes().y).toBeGreaterThan(2);
		view.unmount();
	} finally {
		vi.useRealTimers();
	}
});

function idlePortrait() {
	vi.useFakeTimers();
	vi.stubGlobal("matchMedia", undefined);
	const random = vi.spyOn(Math, "random").mockReturnValue(0.01);
	const view = render(<BotMotion action="idle" />);
	const svg = view.container.querySelector("svg");
	if (!svg) throw new Error("Missing portrait");
	const bounds = vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(280, 20, 40, 40));
	return {
		view,
		svg,
		bounds,
		gesture: () => svg.getAttribute("data-bot-idle"),
		dispose: () => {
			view.unmount();
			random.mockRestore();
			vi.useRealTimers();
		},
	};
}

test("continuous mouse motion cannot interrupt a gesture or prolong a glance", () => {
	const bot = idlePortrait();
	try {
		const move = () => window.dispatchEvent(new MouseEvent("pointermove", { clientX: 20, clientY: 40 }));
		vi.advanceTimersByTime(2600);
		move();
		expect(bot.gesture()).toBe("peek");
		vi.advanceTimersByTime(800);
		move();
		expect(bot.gesture()).toBe("attend");
		for (let i = 0; i < 25; i++) {
			vi.advanceTimersByTime(100);
			move();
		}
		expect(bot.gesture()).toBe("rest");
		expect(bot.bounds.mock.calls.length).toBeLessThanOrEqual(4);
		expect(bot.svg.querySelector("[data-gaze]")).toHaveAttribute("transform", "translate(0 0)");
	} finally {
		bot.dispose();
	}
});

test("a swipe passes by unnoticed and a single tap gets only a short look", () => {
	const bot = idlePortrait();
	try {
		const touch = (type: string, clientY: number) => {
			const e = new MouseEvent(type, { clientX: 20, clientY });
			Object.defineProperty(e, "pointerType", { value: "touch" });
			window.dispatchEvent(e);
		};
		touch("pointerdown", 200);
		touch("pointermove", 90);
		touch("pointerup", 90);
		expect(bot.gesture()).toBe("rest");
		touch("pointerdown", 100);
		touch("pointerup", 100);
		expect(bot.gesture()).toBe("attend");
		vi.advanceTimersByTime(2200);
		touch("pointerdown", 100);
		touch("pointerup", 100);
		expect(bot.gesture()).toBe("rest");
	} finally {
		bot.dispose();
	}
});

test("autonomous gestures give way to a slow droop and closed-eye breathing, then wake on activity", () => {
	const bot = idlePortrait();
	try {
		const seen = new Set();
		for (let i = 0; i < 350; i++) {
			vi.advanceTimersByTime(100);
			seen.add(bot.gesture());
		}
		expect([...seen]).toEqual(["rest", "peek", "blink", "nod", "stretch", "drowsy", "sleep"]);
		const head = bot.svg.querySelector("[data-bot-head]");
		const pose = head?.getAttribute("transform");
		vi.advanceTimersByTime(1200);
		expect(head?.getAttribute("transform")).not.toBe(pose);
		expect(bot.svg.querySelector("[data-blink]")?.getAttribute("transform")).toContain(" 0.13)");
		window.dispatchEvent(new MouseEvent("pointermove"));
		expect(bot.gesture()).toBe("wake");
		vi.advanceTimersByTime(1800);
		expect(bot.gesture()).toBe("rest");
		expect(bot.svg.querySelector("[data-blink]")?.getAttribute("transform")).toContain("scale(1 1)");
	} finally {
		bot.dispose();
	}
});

test("an incoming task can interrupt sleep without leaving a sleeping face or a stray timer", () => {
	const bot = idlePortrait();
	try {
		vi.advanceTimersByTime(35000);
		expect(bot.gesture()).toBe("sleep");
		bot.view.rerender(<BotMotion action="typing" />);
		vi.advanceTimersByTime(600);
		expect(bot.gesture()).toBeNull();
		expect(bot.svg.querySelector('[data-glyph][display="inline"]')).toHaveAttribute("data-glyph", "typing");
		expect(vi.getTimerCount()).toBe(1);
	} finally {
		bot.dispose();
	}
});
