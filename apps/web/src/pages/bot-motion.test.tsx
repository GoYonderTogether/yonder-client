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

test("a resting bot sleeps, responds to typing and settled scrolls, and disconnects off screen", () => {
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
		expect(gaze?.getAttribute("transform")).toMatch(/^translate\(0 4/);
		intersect(false);
		input.dispatchEvent(new Event("input"));
		expect(vi.getTimerCount()).toBe(0);
		view.unmount();
		expect(disconnect).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
});
