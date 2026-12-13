// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { botFacePaths } from "@yonder/chat-model";
import { expect, test } from "vitest";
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
