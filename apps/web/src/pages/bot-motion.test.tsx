// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { botFacePaths } from "@yonder/chat-model";
import { afterEach, expect, test, vi } from "vitest";
import { type BotAction, BotMotion } from "./bot-motion.tsx";

test("the same pair of brand eyes keeps its tilt through interruptions and returns to idle", () => {
	const view = render(<BotMotion action="idle" />);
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
		expect(view.container.querySelector('[data-glyph][display="inline"]')).toHaveAttribute("data-glyph", action);
		expect(view.container.querySelector("[data-symbol]")).toHaveAttribute("opacity", "1");
	}
	expect(raf).not.toHaveBeenCalled();
	view.unmount();
});
